import { describe, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import { eventually, subscribed, useRedis } from '../../../test/fixtures';
import { publishRaw } from '../pubsub';
import { createRawSubscriber } from './index';

const servers = useRedis();

/** Drops every subscriber connection, as a network cut or a failover would. */
async function dropSubscribers(): Promise<void> {
	await servers.redis.client.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
}

function count(seen: Record<string, number>, name: string): void {
	seen[name] = (seen[name] ?? 0) + 1;
}

/** A TCP proxy in front of the spec's Redis, to cut and restore the network. */
function proxy(target: URL, port = 0) {
	type Pipe = { upstream: Promise<Bun.Socket> };
	return Bun.listen<Pipe>({
		hostname: '127.0.0.1',
		port,
		socket: {
			open(client) {
				client.data = {
					upstream: Bun.connect({
						hostname: target.hostname,
						port: Number(target.port),
						socket: {
							data: (_up, bytes) => void client.write(bytes),
							close: () => void client.end(),
						},
					}),
				};
			},
			data: (client, bytes) =>
				void client.data.upstream.then((up) => up.write(bytes)),
			close: (client) => void client.data.upstream.then((up) => up.end()),
		},
	});
}

describe('createRawSubscriber after a drop', () => {
	test('delivery resumes, once per message, round after round', async () => {
		const errors: unknown[] = [];
		const subscriber = createRawSubscriber(servers.redis.client, {
			onError: (error) => void errors.push(error),
		});
		try {
			const seen: string[] = [];
			subscriber.subscribe('t:drop', (raw) => void seen.push(raw));
			await subscriber.ready();
			await subscribed(servers.redis.client, 't:drop');
			for (let round = 1; round <= 2; round += 1) {
				await dropSubscribers();
				await eventually(async () => {
					await subscribed(servers.redis.client, 't:drop');
					return true;
				}, true);
				await subscriber.ready();
				await publishRaw(servers.redis.client, 't:drop', `after-${round}`);
				await eventually(
					() => seen,
					Array.from({ length: round }, (_, n) => `after-${n + 1}`),
				);
			}
			await Bun.sleep(100);
			expect(seen).toEqual(['after-1', 'after-2']);
			expect(errors).toEqual([]);
		} finally {
			await subscriber.close();
		}
	});

	test('names added while a restore runs are each heard once', async () => {
		const subscriber = createRawSubscriber(servers.redis.client);
		try {
			const seen: Record<string, number> = {};
			const names: string[] = [];
			const join = () => {
				const name = `t:many:${names.length}`;
				names.push(name);
				subscriber.subscribe(name, () => count(seen, name));
			};
			for (let n = 0; n < 300; n += 1) join();
			await subscriber.ready();
			await dropSubscribers();
			// a name every millisecond while the 300 are subscribed again
			for (let n = 0; n < 60; n += 1) {
				join();
				await Bun.sleep(1);
			}
			await subscriber.ready();
			await eventually(async () => {
				for (const name of names) await subscribed(servers.redis.client, name);
				return true;
			}, true);
			await subscriber.ready();
			for (const name of names)
				await publishRaw(servers.redis.client, name, 'x');
			await eventually(() => Object.keys(seen).length, names.length);
			await Bun.sleep(150);
			expect(Object.values(seen).every((total) => total === 1)).toBe(true);
		} finally {
			await subscriber.close();
		}
	});

	test('it resumes after an outage longer than the client retries, and when Redis was down at the first subscribe', async () => {
		const target = new URL(servers.redis.uri);
		let cut = proxy(target);
		const port = cut.port;
		const viaProxy = new RedisClient(`redis://127.0.0.1:${port}`, {
			maxRetries: 1,
		});
		await viaProxy.connect();
		const errors: unknown[] = [];
		const subscriber = createRawSubscriber(viaProxy, {
			onError: (error) => void errors.push(error),
		});
		try {
			const seen: string[] = [];
			subscriber.subscribe('t:out', (raw) => void seen.push(raw));
			await subscriber.ready();
			await subscribed(servers.redis.client, 't:out');
			cut.stop(true);
			await Bun.sleep(1500);
			// Down at the first subscribe too: a second name is added meanwhile.
			subscriber.subscribe('t:out2', (raw) => void seen.push(`2:${raw}`));
			cut = proxy(target, port);
			await eventually(async () => {
				await subscribed(servers.redis.client, 't:out');
				await subscribed(servers.redis.client, 't:out2');
				return true;
			}, true);
			await publishRaw(servers.redis.client, 't:out', 'back');
			await publishRaw(servers.redis.client, 't:out2', 'back');
			await eventually(() => [...seen].sort(), ['2:back', 'back']);
			expect(errors.length).toBeGreaterThan(0);
		} finally {
			await subscriber.close();
			viaProxy.close();
			cut.stop(true);
		}
	});
});
