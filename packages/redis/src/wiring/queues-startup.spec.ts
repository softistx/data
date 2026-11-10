import { describe, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import { useRedis } from '../../test/fixtures';
import * as queues from '../../test/wiring/queues';
import { defineRedis } from './config/define-redis';
import { openRedis } from './open-redis';

const servers = useRedis();
const { track } = servers;

describe('a worker started on a client that connects in the background', () => {
	test('reports no error while the connection is still opening, then works', async () => {
		const client = new RedisClient(servers.redis.uri, {
			enableOfflineQueue: false,
		});
		const redis = track(
			await openRedis(defineRedis({ client, prefix: 'boot', queues })),
		);
		expect(client.connected).toBe(false);
		const errors: unknown[] = [];
		const worker = redis.queues.mails.work(() => ({ messageId: 'm1' }));
		worker.on('error', (error) => errors.push(error));
		// A second connect() on the same client is harmless; it waits for the open.
		await client.connect();
		const handle = await redis.queues.mails.add({ to: 'a@b.c' });
		expect(await handle.finished()).toEqual({ messageId: 'm1' });
		await worker.close();
		expect(errors).toEqual([]);
		client.close();
	});

	test('closes without error while the connection never opens', async () => {
		const client = new RedisClient('redis://127.0.0.1:1', {
			enableOfflineQueue: false,
			connectionTimeout: 100,
		});
		const redis = await openRedis(
			defineRedis({ client, prefix: 'down', queues }),
		);
		const errors: unknown[] = [];
		const worker = redis.queues.mails.work(() => ({ messageId: 'm1' }));
		worker.on('error', (error) => errors.push(error));
		await Bun.sleep(50);
		await worker.close();
		await redis.close();
		client.close();
		expect(errors).toEqual([]);
	});
});
