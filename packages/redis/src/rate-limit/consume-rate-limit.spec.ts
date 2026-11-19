import { describe, expect, test } from 'bun:test';
import { loginLimit, useClients, useRedis } from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import { GuardError } from '../errors/guard-error';
import { bindRateLimit } from './bind-rate-limit';
import { consumeRateLimit } from './consume-rate-limit';

const servers = useRedis();
const clients = useClients(servers);
const policy = { key: 'call:ada', limit: 3, per: 60_000 };

describe('consumeRateLimit', () => {
	test('allows the limit, then denies, with the shape of consume', async () => {
		const client = servers.redis.client;
		const results = [];
		for (let i = 0; i < 4; i += 1)
			results.push(await consumeRateLimit(client, policy));
		expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
		expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
		expect(results.every((r) => r.limit === 3)).toBe(true);
		expect(results[0]?.retryAfter).toBe(0);
		expect(results[3]?.retryAfter).toBeGreaterThan(0);
		expect(results[3]?.retryAfter).toBeLessThanOrEqual(20_000);
		expect(Object.keys(results[0] ?? {}).sort()).toEqual([
			'allowed',
			'limit',
			'remaining',
			'resetAfter',
			'retryAfter',
		]);
	});

	test('the policy is per call: another limit on another key', async () => {
		const client = servers.redis.client;
		await consumeRateLimit(client, { ...policy, limit: 1 });
		expect(
			(await consumeRateLimit(client, { ...policy, limit: 1 })).allowed,
		).toBe(false);
		const other = await consumeRateLimit(client, {
			key: 'call:bob',
			limit: 10,
			per: 1000,
		});
		expect(other).toMatchObject({ allowed: true, limit: 10, remaining: 9 });
	});

	test('a cost counts for several, and burst raises the limit', async () => {
		const client = servers.redis.client;
		const first = await consumeRateLimit(client, { ...policy, cost: 2 });
		expect(first).toMatchObject({ allowed: true, remaining: 1 });
		const denied = await consumeRateLimit(client, { ...policy, cost: 2 });
		expect(denied.allowed).toBe(false);
		const burst = await consumeRateLimit(client, {
			key: 'call:burst',
			limit: 1,
			per: 60_000,
			burst: 4,
			cost: 4,
		});
		expect(burst).toMatchObject({ allowed: true, limit: 4, remaining: 0 });
	});

	test('writes the key as given, and a denial counts nothing', async () => {
		const client = servers.redis.client;
		await consumeRateLimit(client, { ...policy, limit: 1 });
		const stored = await client.get('call:ada');
		expect(stored).not.toBeNull();
		await consumeRateLimit(client, { ...policy, limit: 1 });
		expect(await client.get('call:ada')).toBe(stored);
	});

	test('shares the bucket with a bound limit on the same key', async () => {
		const client = servers.redis.client;
		const login = bindRateLimit(client, loginLimit);
		const ip = { ip: '10.0.0.9' };
		await login.consume(ip, 5);
		const result = await consumeRateLimit(client, {
			key: login.keyFor(ip),
			limit: loginLimit.limit,
			per: loginLimit.per,
		});
		expect(result.allowed).toBe(false);
	});

	test('is atomic: concurrent calls never pass the limit', async () => {
		const client = servers.redis.client;
		const results = await Promise.all(
			Array.from({ length: 20 }, () =>
				consumeRateLimit(client, { ...policy, limit: 5 }),
			),
		);
		expect(results.filter((r) => r.allowed)).toHaveLength(5);
	});

	test('refuses a policy that could never work, with a TypeError', async () => {
		const client = servers.redis.client;
		for (const bad of [
			{ ...policy, limit: 0 },
			{ ...policy, per: 1.5 },
			{ ...policy, burst: 0 },
			{ ...policy, key: '' },
		]) {
			expect(await rejection(consumeRateLimit(client, bad))).toBeInstanceOf(
				TypeError,
			);
		}
	});

	test('refuses a bad cost with COST, never quoting the key', async () => {
		const client = servers.redis.client;
		for (const cost of [0, 4, 1.5]) {
			const error = await rejection(
				consumeRateLimit(client, { ...policy, cost }),
			);
			expect(error).toBeInstanceOf(GuardError);
			expect((error as GuardError).code).toBe('COST');
			expect((error as GuardError).message).not.toContain('call:ada');
		}
	});

	test('refuses a bad timeoutMs', async () => {
		const error = await rejection(
			consumeRateLimit(servers.redis.client, { ...policy, timeoutMs: 0 }),
		);
		expect(error).toBeInstanceOf(TypeError);
	});

	test('names the default label or the given one in errors, never the key', async () => {
		const client = servers.redis.client;
		const bad = { ...policy, cost: 9 };
		const byDefault = await rejection(consumeRateLimit(client, bad));
		expect((byDefault as GuardError).message).toBe(
			'consumeRateLimit on "per-call limit": a cost must be a whole number from 1 to the burst of 3',
		);
		expect((byDefault as GuardError).definition).toBe('per-call limit');
		const named = await rejection(
			consumeRateLimit(client, { ...bad, name: 'fields' }),
		);
		expect((named as GuardError).message).toContain('on "fields"');
		expect((named as GuardError).message).not.toContain('call:ada');
	});

	test('a spent deadline is TIMEOUT, naming the label and never the key', async () => {
		const [a, b] = clients();
		await b.send('CLIENT', ['PAUSE', '400', 'WRITE']);
		try {
			const error = await rejection(
				consumeRateLimit(a, { ...policy, name: 'fields', timeoutMs: 30 }),
			);
			expect(error).toBeInstanceOf(GuardError);
			expect((error as GuardError).code).toBe('TIMEOUT');
			expect((error as GuardError).message).toBe(
				'consumeRateLimit on "fields": Redis did not answer within 30ms; the script may still run, and count this cost',
			);
		} finally {
			await b.send('CLIENT', ['UNPAUSE']);
			await a.ping();
		}
	});
});
