import { describe, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import {
	eventually,
	subscribed,
	useRedis,
	userCreated,
} from '../../test/fixtures';
import { proxy } from '../../test/proxy';
import { rejection } from '../../test/rejection';
import * as channels from '../../test/wiring/channels';
import { RedisError } from '../errors/redis-error';
import { defineRedis } from '../wiring/config/define-redis';
import { openRedis } from '../wiring/open-redis';
import { publish, subscribe } from './pubsub';

const servers = useRedis();
const ada = { id: 'u1', email: 'ada@example.com', seats: 1 };

/** Drops every subscriber connection, as a network cut or a failover would. */
async function dropSubscribers(): Promise<void> {
	await servers.redis.client.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
}

describe('typed subscribe after a drop', () => {
	test('top-level subscribe delivers again after the connection was killed', async () => {
		const seen: unknown[] = [];
		await using _running = await subscribe(
			servers.redis.client,
			userCreated,
			(user) => void seen.push(user),
		);
		await subscribed(servers.redis.client, 'user.created');
		await dropSubscribers();
		await eventually(async () => {
			await subscribed(servers.redis.client, 'user.created');
			return true;
		}, true);
		await eventually(async () => {
			await publish(servers.redis.client, userCreated, ada);
			return seen.length > 0;
		}, true);
		// once per message: a restore must not leave two listeners
		const before = seen.length;
		await eventually(() => publish(servers.redis.client, userCreated, ada), 1);
		await eventually(() => seen.length, before + 1);
	});

	test('channels.<key>.subscribe delivers again after the connection was killed', async () => {
		const redis = servers.track(
			await openRedis(defineRedis({ uri: servers.redis.uri, channels })),
		);
		const seen: unknown[] = [];
		await redis.channels.created.subscribe(
			(payload) => void seen.push(payload),
		);
		await dropSubscribers();
		await eventually(async () => {
			await redis.channels.created.publish(ada);
			return seen.length > 0;
		}, true);
	});

	test('it resumes after an outage longer than the client retries', async () => {
		const target = new URL(servers.redis.uri);
		let cut = proxy(target);
		const port = cut.port;
		const viaProxy = new RedisClient(`redis://127.0.0.1:${port}`, {
			maxRetries: 1,
		});
		await viaProxy.connect();
		const seen: unknown[] = [];
		const running = await subscribe(
			viaProxy,
			userCreated,
			(user) => void seen.push(user),
			{ onError: () => undefined },
		);
		const quiet = console.error;
		console.error = () => undefined;
		try {
			await subscribed(servers.redis.client, 'user.created');
			cut.stop(true);
			await Bun.sleep(1500);
			cut = proxy(target, port);
			await eventually(async () => {
				await subscribed(servers.redis.client, 'user.created');
				return true;
			}, true);
			// the old connection may still count at the server for a moment
			await eventually(async () => {
				await publish(servers.redis.client, userCreated, ada);
				return seen.length > 0;
			}, true);
		} finally {
			console.error = quiet;
			await running.close();
			viaProxy.close();
			cut.stop(true);
		}
	});

	test('with Redis down, signal aborts the wait, and a later subscribe reports the error then delivers', async () => {
		const target = new URL(servers.redis.uri);
		let cut = proxy(target);
		const port = cut.port;
		const viaProxy = new RedisClient(`redis://127.0.0.1:${port}`, {
			maxRetries: 1,
		});
		await viaProxy.connect();
		cut.stop(true);
		const errors: unknown[] = [];
		const seen: unknown[] = [];
		try {
			const reason = new Error('gave up');
			const aborted = subscribe(viaProxy, userCreated, () => {}, {
				onConnectionError: () => undefined,
				signal: AbortSignal.abort(reason),
			});
			expect(await rejection(aborted)).toBe(reason);
			// A server that accepts and never answers: the wait does not end by itself.
			const hole = Bun.listen({
				hostname: '127.0.0.1',
				port,
				socket: { data: () => undefined },
			});
			const timed = subscribe(viaProxy, userCreated, () => {}, {
				onConnectionError: () => undefined,
				signal: AbortSignal.timeout(300),
			});
			expect(((await rejection(timed)) as Error).name).toBe('TimeoutError');
			hole.stop(true);

			const pending = subscribe(
				viaProxy,
				userCreated,
				(u) => void seen.push(u),
				{
					onConnectionError: (error) => void errors.push(error),
				},
			);
			await eventually(() => errors.length > 0, true);
			cut = proxy(target, port);
			const running = await pending;
			await eventually(async () => {
				await publish(servers.redis.client, userCreated, ada);
				return seen.length > 0;
			}, true);
			await running.close();
		} finally {
			viaProxy.close();
			cut.stop(true);
		}
	});

	test('redis.close() during a pending channels subscribe rejects it with CLOSED', async () => {
		const target = new URL(servers.redis.uri);
		const cut = proxy(target);
		const redis = await openRedis(
			defineRedis({ uri: `redis://127.0.0.1:${cut.port}`, channels }),
		);
		try {
			cut.stop(true);
			const pending = redis.channels.created.subscribe(() => {}, {
				onConnectionError: () => undefined,
			});
			const outcome = rejection(pending);
			await Bun.sleep(100);
			await redis.close().catch(() => undefined);
			const error = await outcome;
			expect(error).toBeInstanceOf(RedisError);
			expect((error as RedisError).code).toBe('CLOSED');
		} finally {
			cut.stop(true);
		}
	});

	test('aborting the signal after subscribe closes the subscription and its connection', async () => {
		const count = async () =>
			(
				(await servers.redis.client.send('CLIENT', [
					'LIST',
					'TYPE',
					'pubsub',
				])) as string
			)
				.split('\n')
				.filter(Boolean).length;
		const base = await count();
		const controller = new AbortController();
		await subscribe(servers.redis.client, userCreated, () => {}, {
			signal: controller.signal,
		});
		expect(await count()).toBe(base + 1);
		controller.abort();
		await eventually(count, base);
	});

	test('subscriptions on one client share one connection, closed with the last', async () => {
		const count = async () => {
			const list = (await servers.redis.client.send('CLIENT', [
				'LIST',
				'TYPE',
				'pubsub',
			])) as string;
			return list.split('\n').filter(Boolean).length;
		};
		// settled: connections the earlier specs closed may still be leaving
		let base = -1;
		await eventually(async () => {
			const first = await count();
			await Bun.sleep(150);
			base = await count();
			return first === base;
		}, true);
		const others = await publish(servers.redis.client, userCreated, ada);
		const first = await subscribe(servers.redis.client, userCreated, () => {});
		const second = await subscribe(servers.redis.client, userCreated, () => {});
		expect(await count()).toBe(base + 1);
		// two subscriptions, one connection: one more subscriber, not two
		expect(await publish(servers.redis.client, userCreated, ada)).toBe(
			others + 1,
		);
		await first.close();
		expect(await count()).toBe(base + 1);
		await second.close();
		await eventually(count, base);
	});
});
