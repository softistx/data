import { describe, expect, test } from 'bun:test';
import { eventually, useRedis } from '../../../test/fixtures';
import type { RedisError } from '../../errors/redis-error';
import { publishRaw } from '../pubsub';
import { createRawSubscriber, type RawSubscriber } from './index';

const servers = useRedis();
const numsub = async (name: string): Promise<number> => {
	const reply = (await servers.redis.client.send('PUBSUB', [
		'NUMSUB',
		name,
	])) as [string, number];
	return Number(reply[1]);
};

/** Runs `body` with a subscriber that is closed whatever happens. */
async function using(
	body: (subscriber: RawSubscriber, errors: unknown[][]) => Promise<void>,
): Promise<void> {
	const errors: unknown[][] = [];
	const subscriber = createRawSubscriber(servers.redis.client, {
		onError: (...args) => void errors.push(args),
	});
	try {
		await body(subscriber, errors);
	} finally {
		await subscriber.close();
	}
}

describe('createRawSubscriber', () => {
	test('hands the raw string of a channel named at runtime', () =>
		using(async (subscriber) => {
			const seen: string[] = [];
			const room = subscriber.subscribe('room:1', (raw) => void seen.push(raw));
			expect(room.channel).toBe('room:1');
			await subscriber.ready();
			expect(
				await publishRaw(servers.redis.client, 'room:1', 'not json {'),
			).toBe(1);
			await eventually(() => seen, ['not json {']);
		}));

	test('many names and handlers share one connection and one SUBSCRIBE', () =>
		using(async (subscriber) => {
			const a: string[] = [];
			const b: string[] = [];
			const other: string[] = [];
			subscriber.subscribe('t:a', (raw) => void a.push(raw));
			subscriber.subscribe('t:a', (raw) => void b.push(raw));
			subscriber.subscribe('t:b', (raw) => void other.push(raw));
			await subscriber.ready();
			expect(await numsub('t:a')).toBe(1);
			await publishRaw(servers.redis.client, 't:a', 'x');
			await eventually(() => [a, b, other], [['x'], ['x'], []]);
		}));

	test('UNSUBSCRIBE is sent when the last handler closes, not before', () =>
		using(async (subscriber) => {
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
		}));

	test('a handler that throws reaches onError with its channel and message', () =>
		using(async (subscriber, errors) => {
			const seen: string[] = [];
			subscriber.subscribe('t:e', () => {
				throw new Error('handler failed');
			});
			subscriber.subscribe('t:e', (raw) => void seen.push(raw));
			await subscriber.ready();
			await publishRaw(servers.redis.client, 't:e', 'x');
			await eventually(() => seen, ['x']);
			expect((errors[0]?.[0] as Error | undefined)?.message).toBe(
				'handler failed',
			);
			expect(errors[0]?.[1]).toEqual({ channel: 't:e', raw: 'x' });
		}));

	test('an async handler that rejects reaches onError, not the process', () =>
		using(async (subscriber, errors) => {
			subscriber.subscribe('t:async', async () => {
				await Promise.resolve();
				throw new Error('async failed');
			});
			await subscriber.ready();
			await publishRaw(servers.redis.client, 't:async', 'x');
			await eventually(() => errors.length, 1);
			expect((errors[0]?.[0] as Error | undefined)?.message).toBe(
				'async failed',
			);
			expect(errors[0]?.[1]).toEqual({ channel: 't:async', raw: 'x' });
		}));

	test('subscribe on a closed subscriber is a CLOSED RedisError, and close is idempotent', async () => {
		const subscriber = createRawSubscriber(servers.redis.client);
		subscriber.subscribe('t:c', () => undefined);
		await subscriber.ready();
		await Promise.all([subscriber.close(), subscriber.close()]);
		await subscriber.close();
		let thrown: RedisError | undefined;
		try {
			subscriber.subscribe('t:c', () => undefined);
		} catch (error) {
			thrown = error as RedisError;
		}
		expect(thrown?.code).toBe('CLOSED');
		expect(thrown?.key).toBe('');
		expect(thrown?.message).toContain('createRawSubscriber was closed');
		expect(await publishRaw(servers.redis.client, 't:c', 'x')).toBe(0);
	});

	test('a subscription and a subscriber are AsyncDisposable', async () => {
		await using subscriber = createRawSubscriber(servers.redis.client);
		{
			await using _room = subscriber.subscribe('t:d', () => undefined);
			await subscriber.ready();
			expect(await publishRaw(servers.redis.client, 't:d', 'x')).toBe(1);
		}
		expect(await publishRaw(servers.redis.client, 't:d', 'x')).toBe(0);
	});

	test('an aborted signal closes the subscription', () =>
		using(async (subscriber) => {
			const controller = new AbortController();
			const seen: string[] = [];
			subscriber.subscribe('t:s', (raw) => void seen.push(raw), {
				signal: controller.signal,
			});
			await subscriber.ready();
			controller.abort();
			await subscriber.ready();
			expect(await publishRaw(servers.redis.client, 't:s', 'x')).toBe(0);
			expect(seen).toEqual([]);
		}));
});
