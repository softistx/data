import { describe, expect, test } from 'bun:test';
import type { RedisClient } from 'bun';
import { CLOSE_WAIT_MS } from './context';
import { createRawSubscriber } from './index';

describe('createRawSubscriber close', () => {
	test('a connection that opens after close() gave up is closed when it does', async () => {
		let closes = 0;
		const late = {
			connect: async () => {},
			subscribe: async () => 1,
			unsubscribe: async () => 1,
			close: () => {
				closes += 1;
			},
		} as unknown as RedisClient;
		// The duplicate resolves only after close() stopped waiting for it.
		const client = {
			duplicate: async () => {
				await Bun.sleep(CLOSE_WAIT_MS * 2 + 200);
				return late;
			},
		} as unknown as RedisClient;
		const subscriber = createRawSubscriber(client, { onError: () => {} });
		subscriber.subscribe('t:late', () => {});
		// Let the queued SUBSCRIBE start opening the connection.
		await Bun.sleep(50);
		await subscriber.close();
		expect(closes).toBe(0);
		await Bun.sleep(CLOSE_WAIT_MS + 500);
		expect(closes).toBe(1);
	});
});
