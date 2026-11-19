import { describe, expect, test } from 'bun:test';
import { eventually, subscribed, useRedis } from '../../../test/fixtures';
import { publishRaw } from '../pubsub';
import { createRawSubscriber } from './index';

const servers = useRedis();

describe('createRawSubscriber listeners', () => {
	test('one listener per channel after the first restore, delivered once', async () => {
		const client = servers.redis.client;
		// The listeners Bun holds: SUBSCRIBEd and not yet UNSUBSCRIBEd.
		const held = new Set<unknown>();
		const duplicate = client.duplicate.bind(client);
		client.duplicate = async () => {
			const redis = await duplicate();
			const subscribe = redis.subscribe.bind(redis);
			const unsubscribe = redis.unsubscribe.bind(redis);
			// biome-ignore lint/suspicious/noExplicitAny: wraps an overloaded method
			(redis as any).subscribe = (name: string, listener: unknown) => {
				held.add(listener);
				// biome-ignore lint/suspicious/noExplicitAny: forwards the overload
				return (subscribe as any)(name, listener);
			};
			// biome-ignore lint/suspicious/noExplicitAny: wraps an overloaded method
			(redis as any).unsubscribe = (name: string, listener?: unknown) => {
				held.delete(listener);
				// biome-ignore lint/suspicious/noExplicitAny: forwards the overload
				return (unsubscribe as any)(name, listener);
			};
			return redis;
		};
		const subscriber = createRawSubscriber(client);
		try {
			const seen: string[] = [];
			subscriber.subscribe('t:inert', (raw) => void seen.push(raw));
			await subscriber.ready();
			await subscribed(client, 't:inert');
			// The first drop: its restore must replace the initial listener.
			await client.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
			await eventually(async () => {
				await subscribed(client, 't:inert');
				return true;
			}, true);
			await subscriber.ready();
			await Bun.sleep(300);
			await subscriber.ready();
			expect(held.size).toBe(1);
			await publishRaw(client, 't:inert', 'one');
			await eventually(() => seen, ['one']);
			await Bun.sleep(100);
			expect(seen).toEqual(['one']);
		} finally {
			client.duplicate = duplicate;
			await subscriber.close();
		}
	});
});
