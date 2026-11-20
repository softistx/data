import { afterEach, describe, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import { blocked } from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import { redisBinary } from '../../test/server';
import * as limits from '../../test/wiring/limits';
import * as queues from '../../test/wiring/queues';
import { defineRedis } from '../wiring/config/define-redis';
import { openRedis } from '../wiring/open-redis';
import {
	type BackgroundConnectOptions,
	connectInBackground,
} from './background';

/**
 * A Redis the spec starts *after* the client exists, on a port it chose, which
 * is what a host reboot does to an application: it is up first, Redis second.
 */
async function freePort(): Promise<number> {
	const probe = Bun.listen({
		hostname: '127.0.0.1',
		port: 0,
		socket: { data() {} },
	});
	const { port } = probe;
	probe.stop(true);
	return port;
}

const spawned: Bun.Subprocess[] = [];
const clients: RedisClient[] = [];
afterEach(() => {
	for (const client of clients.splice(0)) client.close();
	for (const child of spawned.splice(0)) child.kill();
});

async function startAt(port: number): Promise<Bun.Subprocess> {
	const child = Bun.spawn(
		[
			await redisBinary(),
			'--port',
			String(port),
			'--save',
			'',
			'--bind',
			'127.0.0.1',
		],
		{ stdout: 'ignore', stderr: 'ignore' },
	);
	spawned.push(child);
	return child;
}

/** Bun's client, as the consumers open it: unconnected, nothing queued while down. */
function unconnected(port: number): RedisClient {
	const client = new RedisClient(`redis://127.0.0.1:${port}`, {
		enableOfflineQueue: false,
		connectionTimeout: 300,
		autoReconnect: false,
	});
	clients.push(client);
	return client;
}

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await check()) return;
		await Bun.sleep(50);
	}
	throw new Error(`not true after ${ms}ms`);
}

/** Redis answers on the port: polled, so a slow spawn is waited for, not guessed. */
async function answering(port: number): Promise<void> {
	await until(async () => {
		const probe = new RedisClient(`redis://127.0.0.1:${port}`, {
			autoReconnect: false,
			connectionTimeout: 300,
		});
		try {
			await probe.connect();
			return true;
		} catch {
			return false;
		} finally {
			probe.close();
		}
	});
}

/** Counts the connect() calls the package makes, so "retrying" is observed. */
function countConnects(client: RedisClient): { count: number } {
	const seen = { count: 0 };
	const original = client.connect.bind(client);
	client.connect = () => {
		seen.count += 1;
		return original();
	};
	return seen;
}

/** Absence cannot be polled for; this only bounds a check that passes when nothing happens. */
const QUIET_MS = 500;

const fast = { backoff: { initialMs: 50, maxMs: 200 } };

describe('the bug: a first connect() that fails is never retried by Bun', () => {
	test('commands keep failing after Redis is up', async () => {
		const port = await freePort();
		const client = unconnected(port);
		await client.connect().catch(() => undefined);
		await startAt(port);
		await answering(port);
		const error = await rejection(client.get('k'));
		expect(error).toBeInstanceOf(Error);
		expect(client.connected).toBe(false);
	}, 30_000);
});

describe("Redis later than Bun's own retries", () => {
	test('the package retries once Bun has given up (maxRetries spent)', async () => {
		const port = await freePort();
		// Bun\'s reconnect stays on, with few retries: it gives up fast, the way
		// the default 10 retries do after about 40 s against a Redis that is late.
		const client = new RedisClient(`redis://127.0.0.1:${port}`, {
			enableOfflineQueue: false,
			connectionTimeout: 200,
			maxRetries: 1,
		});
		clients.push(client);
		const events: string[] = [];
		const background = connectInBackground(client, {
			...fast,
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		// Bun\'s own attempts are spent: connect() has rejected at least once.
		await until(() => events.includes('down'), 60_000);
		expect(client.connected).toBe(false);
		await startAt(port);
		await background.connected;
		expect(events).toEqual(['down', 'up']);
		await client.set('k', 'v');
		expect(await client.get('k')).toBe('v');
	}, 90_000);
});

describe('connectInBackground', () => {
	test.each([
		{ initialMs: 0 },
		{ initialMs: 1.5 },
		{ initialMs: -1 },
		{ maxMs: 0 },
		{ maxMs: Number.NaN },
	])('a backoff that is not a pause is refused: %p', (backoff) => {
		const client = unconnected(1);
		expect(() => connectInBackground(client, { backoff })).toThrow(
			/backoff\.(initialMs|maxMs)/,
		);
	});

	test('retries until Redis answers, and reports down and up once each', async () => {
		const port = await freePort();
		const client = unconnected(port);
		const events: string[] = [];
		const background = connectInBackground(client, {
			...fast,
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		await until(() => events.includes('down'));
		expect(events).toEqual(['down']);
		await startAt(port);
		await background.connected;
		expect(events).toEqual(['down', 'up']);
		await client.set('k', 'v');
		expect(await client.get('k')).toBe('v');
	}, 30_000);

	test('a Redis that is up at once reports nothing', async () => {
		const port = await freePort();
		await startAt(port);
		await until(async () => {
			const probe = new RedisClient(`redis://127.0.0.1:${port}`);
			clients.push(probe);
			return await probe.connect().then(
				() => true,
				() => false,
			);
		});
		const events: string[] = [];
		const client = unconnected(port);
		const background = connectInBackground(client, {
			...fast,
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		await background.connected;
		expect(events).toEqual([]);
	}, 30_000);

	test('stop() ends the retries: a Redis that comes later is not joined', async () => {
		const port = await freePort();
		const client = unconnected(port);
		const attempts = countConnects(client);
		const background = connectInBackground(client, fast);
		await until(() => attempts.count >= 2);
		background.stop();
		background.stop();
		await Bun.sleep(QUIET_MS);
		const after = attempts.count;
		await startAt(port);
		await answering(port);
		await Bun.sleep(QUIET_MS);
		expect(attempts.count).toBe(after);
		expect(client.connected).toBe(false);
	}, 30_000);

	test('a callback that throws does not end the retries', async () => {
		const port = await freePort();
		const client = unconnected(port);
		const background = connectInBackground(client, {
			...fast,
			onDown: () => {
				throw new Error('log failed');
			},
		});
		await startAt(port);
		await background.connected;
		expect(client.connected).toBe(true);
	}, 30_000);

	test('a caller that still calls connect() itself breaks nothing', async () => {
		const port = await freePort();
		const client = unconnected(port);
		const background = connectInBackground(client, fast);
		client.connect().catch(() => undefined);
		await startAt(port);
		await background.connected;
		await client.set('k', 'v');
		expect(await client.get('k')).toBe('v');
	}, 30_000);
});

describe('a connection that drops after it was established', () => {
	/** Bun's client with few retries, so it gives up fast, as it does after 30 to 40 s by default. */
	function fragile(port: number): RedisClient {
		const client = new RedisClient(`redis://127.0.0.1:${port}`, {
			enableOfflineQueue: false,
			connectionTimeout: 200,
			maxRetries: 1,
		});
		clients.push(client);
		return client;
	}

	async function connectedAt(port: number) {
		const redis = await startAt(port);
		await answering(port);
		return redis;
	}

	test('keeps retrying past maxRetries, reports down and up once per outage', async () => {
		const port = await freePort();
		const first = await connectedAt(port);
		const client = fragile(port);
		await client.connect();
		const events: string[] = [];
		const background = connectInBackground(client, {
			...fast,
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		await background.connected;
		expect(events).toEqual([]);

		first.kill();
		await until(() => events.includes('down'));
		// Down for longer than Bun's retries: the client has given up.
		await until(() => !client.connected);
		await Bun.sleep(QUIET_MS);
		expect(events).toEqual(['down']);
		await startAt(port);
		await until(() => events.includes('up'));
		// No new connect() of ours: the package reconnected.
		await client.set('k', 'v');
		expect(await client.get('k')).toBe('v');
		expect(events).toEqual(['down', 'up']);

		// A second outage is reported once more, and recovered the same way.
		const second = spawned[spawned.length - 1];
		second?.kill();
		await until(() => events.length === 3);
		await startAt(port);
		await until(() => events.length === 4);
		expect(events).toEqual(['down', 'up', 'down', 'up']);
		expect(await client.get('k')).toBeNull();
		background.stop();
	}, 60_000);

	test('stop() after the connection was made ends the retries of a later drop', async () => {
		const port = await freePort();
		const first = await connectedAt(port);
		const client = fragile(port);
		await client.connect();
		const events: string[] = [];
		const attempts = countConnects(client);
		const background = connectInBackground(client, {
			...fast,
			onDown: () => events.push('down'),
		});
		await background.connected;
		background.stop();
		first.kill();
		await until(() => !client.connected);
		await Bun.sleep(QUIET_MS);
		await startAt(port);
		await answering(port);
		await Bun.sleep(QUIET_MS);
		expect(attempts.count).toBe(0);
		expect(events).toEqual([]);
		expect(client.connected).toBe(false);
	}, 30_000);

	test('stop() during an outage ends the retries', async () => {
		const port = await freePort();
		const first = await connectedAt(port);
		const client = fragile(port);
		await client.connect();
		const events: string[] = [];
		const attempts = countConnects(client);
		const background = connectInBackground(client, {
			...fast,
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		first.kill();
		await until(() => events.includes('down'));
		await until(() => attempts.count >= 2);
		background.stop();
		await Bun.sleep(QUIET_MS);
		const after = attempts.count;
		await startAt(port);
		await answering(port);
		await Bun.sleep(QUIET_MS);
		expect(attempts.count).toBe(after);
		expect(events).toEqual(['down']);
	}, 30_000);

	test("a handler on the client's onclose is still called", async () => {
		const port = await freePort();
		const first = await connectedAt(port);
		const client = fragile(port);
		await client.connect();
		let closed = 0;
		client.onclose = () => {
			closed += 1;
		};
		const background = connectInBackground(client, fast);
		first.kill();
		await until(() => closed >= 1);
		background.stop();
	}, 30_000);

	test('the client reports itself closed when its onclose runs, and only then is the outage taken', async () => {
		const port = await freePort();
		const first = await connectedAt(port);
		const client = fragile(port);
		await client.connect();
		const seen: boolean[] = [];
		client.onclose = () => {
			seen.push(client.connected);
		};
		const events: string[] = [];
		const background = connectInBackground(client, {
			...fast,
			onDown: () => events.push('down'),
		});
		await background.connected;
		first.kill();
		await until(() => events.includes('down'));
		expect(seen.length).toBeGreaterThanOrEqual(1);
		expect(seen.every((connected) => !connected)).toBe(true);
		background.stop();
	}, 30_000);

	test('a close notice while the client still says it is connected is not an outage', async () => {
		let connected = true;
		const stub = {
			get connected() {
				return connected;
			},
			onclose: undefined as ((error: Error) => void) | undefined,
			close() {},
			connect: async () => {
				connected = true;
			},
		};
		const events: string[] = [];
		const background = connectInBackground(stub as unknown as RedisClient, {
			...fast,
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		await background.connected;
		stub.onclose?.(new Error('spurious'));
		await Bun.sleep(QUIET_MS);
		expect(events).toEqual([]);
		connected = false;
		stub.onclose?.(new Error('closed'));
		await until(() => events.includes('up'));
		expect(events).toEqual(['down', 'up']);
		background.stop();
	});

	test('client.close() by its owner ends the retries too', async () => {
		const port = await freePort();
		await connectedAt(port);
		const client = fragile(port);
		await client.connect();
		const attempts = countConnects(client);
		const events: string[] = [];
		connectInBackground(client, { ...fast, onDown: () => events.push('down') });
		client.close();
		await Bun.sleep(QUIET_MS);
		expect(attempts.count).toBe(0);
		expect(events).toEqual([]);
	}, 30_000);

	test('openRedis: close() ends the retries of a later drop, and the connection recovers meanwhile', async () => {
		const port = await freePort();
		const first = await connectedAt(port);
		const client = fragile(port);
		const events: string[] = [];
		const redis = await openRedis(
			defineRedis({
				client,
				prefix: 'app',
				limits,
				background: {
					...fast,
					onDown: () => events.push('down'),
					onUp: () => events.push('up'),
				},
			}),
		);
		try {
			await until(() => client.connected);
			first.kill();
			await until(() => events.includes('down'));
			await startAt(port);
			await until(() => events.includes('up'));
			expect(
				(await redis.limits.login.consume({ ip: '4.4.4.4' })).allowed,
			).toBe(true);
		} finally {
			await redis.close();
		}
	}, 45_000);

	// nxgt-data#449: the worker waits on a connection of its own, which the
	// background reconnect never re-opened; after `onUp` it failed forever.
	test('openRedis: a running worker takes jobs again after Redis restarts', async () => {
		const port = await freePort();
		const first = await connectedAt(port);
		const client = fragile(port);
		const events: string[] = [];
		const redis = await openRedis(
			defineRedis({
				client,
				prefix: 'app',
				queues,
				background: {
					...fast,
					onDown: () => events.push('down'),
					onUp: () => events.push('up'),
				},
			}),
		);
		try {
			await until(() => client.connected);
			const seen: string[] = [];
			const worker = redis.queues.mails.work((job) => {
				seen.push(job.data.to);
				return { messageId: job.data.to };
			});
			let errors = 0;
			worker.on('error', () => {
				errors += 1;
			});
			const before = await redis.queues.mails.add({ to: 'before' });
			expect(await before.finished()).toEqual({ messageId: 'before' });
			// Idle, blocked on its own connection, when Redis goes.
			await blocked(client);

			first.kill();
			await until(() => events.includes('down'));
			// Down past Bun's own retries, of the client and of the waiter.
			await until(() => !client.connected);
			await startAt(port);
			await until(() => events.includes('up'));

			// It waits on its queue again, instead of failing each second.
			await blocked(client);
			const settled = errors;
			await Bun.sleep(1_500);
			expect(errors).toBe(settled);
			const after = await redis.queues.mails.add({ to: 'after' });
			expect(await after.finished()).toEqual({ messageId: 'after' });
			expect(seen).toEqual(['before', 'after']);
			await worker.close();
		} finally {
			await redis.close();
		}
	}, 45_000);
});

describe('openRedis with a client that is not connected', () => {
	const open = (client: RedisClient, background?: BackgroundConnectOptions) =>
		openRedis(
			defineRedis({
				client,
				prefix: 'app',
				limits,
				queues,
				...(background ? { background } : {}),
			}),
		);

	test('queue workers and limits recover when Redis starts after the app', async () => {
		const port = await freePort();
		const client = unconnected(port);
		const events: string[] = [];
		const redis = await open(client, {
			...fast,
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		try {
			// Down: a call fails at once, it does not hang.
			expect(
				await rejection(redis.limits.login.consume({ ip: '1.1.1.1' })),
			).toBeInstanceOf(Error);
			const seen: string[] = [];
			const worker = redis.queues.mails.work((job) => {
				seen.push(job.data.to);
				return { messageId: 'm1' };
			});
			await until(() => events.includes('down'));
			await startAt(port);
			await until(() => client.connected);
			expect(events).toEqual(['down', 'up']);

			const allowed = await redis.limits.login.consume({ ip: '1.1.1.1' });
			expect(allowed.allowed).toBe(true);
			const handle = await redis.queues.mails.add(
				{ to: 'a@b.c' },
				{ id: 'j1' },
			);
			expect(await handle.finished()).toEqual({ messageId: 'm1' });
			expect(seen).toEqual(['a@b.c']);
			await worker.close();
		} finally {
			await redis.close();
		}
	}, 45_000);

	test('close() stops the retries, and leaves the client to its owner', async () => {
		const port = await freePort();
		const client = unconnected(port);
		const attempts = countConnects(client);
		const redis = await open(client, fast);
		await until(() => attempts.count >= 2);
		await redis.close();
		await Bun.sleep(QUIET_MS);
		const after = attempts.count;
		await startAt(port);
		await answering(port);
		await Bun.sleep(QUIET_MS);
		expect(attempts.count).toBe(after);
		expect(client.connected).toBe(false);
	}, 30_000);

	test('a client that is already connected is left alone', async () => {
		const port = await freePort();
		await startAt(port);
		const client = unconnected(port);
		await until(() =>
			client.connect().then(
				() => true,
				() => false,
			),
		);
		const events: string[] = [];
		const redis = await open(client, {
			onDown: () => events.push('down'),
			onUp: () => events.push('up'),
		});
		expect((await redis.limits.login.consume({ ip: '2.2.2.2' })).allowed).toBe(
			true,
		);
		await redis.close();
		expect(events).toEqual([]);
		expect(client.connected).toBe(true);
	}, 30_000);

	test('a consumer that still calls client.connect() itself is unchanged', async () => {
		const port = await freePort();
		const client = unconnected(port);
		const redis = await open(client, fast);
		client.connect().catch(() => undefined);
		await startAt(port);
		await until(() => client.connected);
		expect((await redis.limits.login.consume({ ip: '3.3.3.3' })).allowed).toBe(
			true,
		);
		await redis.close();
	}, 30_000);

	test('background beside a uri is refused', () => {
		expect(() =>
			defineRedis({ uri: 'redis://127.0.0.1:1', background: {} } as never),
		).toThrow(/background beside a uri/);
	});
});
