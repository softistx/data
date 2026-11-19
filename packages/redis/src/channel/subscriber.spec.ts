import { describe, expect, test } from 'bun:test';
import { eventually, subscribed, useRedis } from '../../test/fixtures';
import type { RedisError } from '../errors/redis-error';
import { publishRaw } from './pubsub';
import { createSubscriber } from './subscriber';

const servers = useRedis();

/** Drops every subscriber connection, as a network cut or a failover would. */
async function dropSubscribers(): Promise<void> {
	await servers.redis.client.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
}

describe('createSubscriber', () => {
	test('hands the raw string of a channel named at runtime', async () => {
		const subscriber = createSubscriber(servers.redis.client);
		const seen: string[] = [];
		const room = subscriber.subscribe('room:1', (raw) => void seen.push(raw));
		expect(room.channel).toBe('room:1');
		await subscriber.ready();
		expect(await publishRaw(servers.redis.client, 'room:1', 'not json {')).toBe(
			1,
		);
		await eventually(() => seen, ['not json {']);
		await subscriber.close();
	});

	test('many channels and handlers share one connection and one SUBSCRIBE', async () => {
		const subscriber = createSubscriber(servers.redis.client);
		const a: string[] = [];
		const b: string[] = [];
		const other: string[] = [];
		subscriber.subscribe('t:a', (raw) => void a.push(raw));
		subscriber.subscribe('t:a', (raw) => void b.push(raw));
		subscriber.subscribe('t:b', (raw) => void other.push(raw));
		await subscriber.ready();
		const reply = (await servers.redis.client.send('PUBSUB', [
			'NUMSUB',
			't:a',
		])) as [string, number];
		expect(Number(reply[1])).toBe(1);
		await publishRaw(servers.redis.client, 't:a', 'x');
		await eventually(() => [a, b, other], [['x'], ['x'], []]);
		await subscriber.close();
	});

	test('UNSUBSCRIBE is sent when the last handler closes, not before', async () => {
		const subscriber = createSubscriber(servers.redis.client);
		const first: string[] = [];
		const second: string[] = [];
		const one = subscriber.subscribe('t:r', (raw) => void first.push(raw));
		const two = subscriber.subscribe('t:r', (raw) => void second.push(raw));
		await subscriber.ready();
		await one.close();
		await one.close();
		expect(await publishRaw(servers.redis.client, 't:r', 'a')).toBe(1);
		await eventually(() => second, ['a']);
		await two.close();
		expect(await publishRaw(servers.redis.client, 't:r', 'b')).toBe(0);
		expect(first).toEqual([]);
		await subscriber.close();
	});

	test('a handler that throws reaches onError and the others still hear', async () => {
		const errors: unknown[] = [];
		const subscriber = createSubscriber(servers.redis.client, {
			onError: (error) => void errors.push(error),
		});
		const seen: string[] = [];
		subscriber.subscribe('t:e', () => {
			throw new Error('handler failed');
		});
		subscriber.subscribe('t:e', (raw) => void seen.push(raw));
		await subscriber.ready();
		await publishRaw(servers.redis.client, 't:e', 'x');
		await eventually(() => seen, ['x']);
		expect((errors[0] as Error).message).toBe('handler failed');
		await subscriber.close();
	});

	test('delivery resumes after the connection drops, once per message', async () => {
		const errors: unknown[] = [];
		const subscriber = createSubscriber(servers.redis.client, {
			onError: (error) => void errors.push(error),
		});
		const seen: string[] = [];
		subscriber.subscribe('t:drop', (raw) => void seen.push(raw));
		await subscriber.ready();
		await subscribed(servers.redis.client, 't:drop');
		for (let round = 1; round <= 2; round += 1) {
			await dropSubscribers();
			await subscriber.ready();
			// the drop is detected, the connection is back and subscribed again
			await eventually(async () => {
				await subscribed(servers.redis.client, 't:drop');
				return true;
			}, true);
			await publishRaw(servers.redis.client, 't:drop', `after-${round}`);
			await eventually(
				() => seen,
				[...Array.from({ length: round }, (_, n) => `after-${n + 1}`)],
			);
		}
		await subscriber.close();
	});

	test('a closed subscriber refuses subscribe, and close is idempotent', async () => {
		const subscriber = createSubscriber(servers.redis.client);
		subscriber.subscribe('t:c', () => undefined);
		await subscriber.ready();
		await subscriber.close();
		await subscriber.close();
		try {
			subscriber.subscribe('t:c', () => undefined);
			throw new Error('did not throw');
		} catch (error) {
			expect((error as RedisError).code).toBe('CONNECTION');
		}
		expect(await publishRaw(servers.redis.client, 't:c', 'x')).toBe(0);
	});

	test('a subscription is AsyncDisposable', async () => {
		const subscriber = createSubscriber(servers.redis.client);
		{
			await using _room = subscriber.subscribe('t:d', () => undefined);
			await subscriber.ready();
			expect(await publishRaw(servers.redis.client, 't:d', 'x')).toBe(1);
		}
		expect(await publishRaw(servers.redis.client, 't:d', 'x')).toBe(0);
		await subscriber.close();
	});
});
