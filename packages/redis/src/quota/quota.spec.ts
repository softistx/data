import { describe, expect, test } from 'bun:test';
import { useRedis } from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import { GuardError } from '../errors/guard-error';
import { bindQuota } from './bind-quota';
import { defineQuota } from './define-quota';

const servers = useRedis();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const daily = defineQuota({
	name: 'ai.cap',
	key: (p: { ws: string }) => p.ws,
	cap: 3,
	window: 'utc-day',
});
const quota = () => bindQuota(servers.redis.client, daily);
const ws = { ws: 'w1' };

describe('defineQuota', () => {
	test('refuses what could never work', () => {
		const base = {
			name: 'q',
			key: () => 'k',
			cap: 1,
			window: 'utc-day' as const,
		};
		expect(() => defineQuota({ ...base, name: '' })).toThrow(TypeError);
		expect(() => defineQuota({ ...base, cap: 0 })).toThrow(/cap of 0/);
		expect(() => defineQuota({ ...base, window: 0 })).toThrow(/window of 0/);
		expect(() => defineQuota({ ...base, window: 'day' as never })).toThrow(
			/window of day/,
		);
	});
	test('is frozen', () => {
		expect(Object.isFrozen(daily)).toBe(true);
	});
});

describe('reserve', () => {
	test('counts up to the cap, then refuses without counting', async () => {
		const q = quota();
		const results = [];
		for (let i = 0; i < 5; i += 1) results.push(await q.reserve(ws));
		expect(results.map((r) => r.allowed)).toEqual([
			true,
			true,
			true,
			false,
			false,
		]);
		expect(results.map((r) => r.used)).toEqual([1, 2, 3, 3, 3]);
		expect(results[0]?.remaining).toBe(2);
		expect(results[3]?.remaining).toBe(0);
		expect(results[3]?.cap).toBe(3);
	});

	test('resetAfter is the delay to the next UTC midnight', async () => {
		const before = Date.now();
		const r = await quota().reserve(ws);
		const midnight = Math.ceil(before / 86_400_000) * 86_400_000;
		expect(Math.abs(r.resetAfter - (midnight - before))).toBeLessThan(5_000);
		expect(r.period).toBe(Math.floor(before / 86_400_000));
	});

	test('a cost counts for several units and is refused whole', async () => {
		const q = quota();
		expect((await q.reserve(ws, 2)).used).toBe(2);
		const over = await q.reserve(ws, 2);
		expect(over.allowed).toBe(false);
		expect(over.used).toBe(2);
		expect((await q.reserve(ws, 1)).allowed).toBe(true);
	});

	test('keys are independent', async () => {
		const q = quota();
		await q.reserve(ws, 3);
		expect((await q.reserve({ ws: 'w2' })).allowed).toBe(true);
	});

	test('concurrent calls never pass the cap', async () => {
		const q = quota();
		const results = await Promise.all(
			Array.from({ length: 20 }, () => q.reserve(ws)),
		);
		expect(results.filter((r) => r.allowed)).toHaveLength(3);
		expect((await q.peek(ws, 0)).used).toBe(3);
	});

	test('a bad cost is a GuardError COST, before anything is sent', async () => {
		for (const cost of [0, -1, 1.5, 4, Number.NaN]) {
			const e = await rejection(quota().reserve(ws, cost));
			expect(e).toBeInstanceOf(GuardError);
			expect((e as GuardError).code).toBe('COST');
		}
	});

	test('the stored key expires after the next window', async () => {
		const q = quota();
		await q.reserve(ws);
		const key = `${q.keyFor(ws)}:${Math.floor(Date.now() / 86_400_000)}`;
		const ttl = await servers.redis.client.pttl(key);
		expect(ttl).toBeGreaterThan(86_400_000);
		expect(ttl).toBeLessThanOrEqual(2 * 86_400_000);
	});
});

describe('peek', () => {
	test('counts nothing, and cost 0 reads the count', async () => {
		const q = quota();
		await q.reserve(ws);
		expect((await q.peek(ws)).used).toBe(1);
		expect((await q.peek(ws, 0)).used).toBe(1);
		expect((await q.peek(ws, 3)).allowed).toBe(false);
		expect((await q.peek(ws, 0)).used).toBe(1);
	});
	test('an empty window reads 0', async () => {
		const r = await quota().peek(ws, 0);
		expect(r).toMatchObject({ allowed: true, used: 0, remaining: 3 });
	});
});

describe('enforce', () => {
	test('throws QUOTA_EXCEEDED with retryAfter once spent', async () => {
		const q = quota();
		await q.enforce(ws, 3);
		const e = (await rejection(q.enforce(ws))) as GuardError;
		expect(e).toBeInstanceOf(GuardError);
		expect(e.code).toBe('QUOTA_EXCEEDED');
		expect(e.definition).toBe('ai.cap');
		expect(e.retryAfter).toBeGreaterThan(0);
		expect(e.message).not.toContain('w1');
	});
});

describe('release', () => {
	test('gives a unit back', async () => {
		const q = quota();
		await q.reserve(ws, 3);
		await q.release(ws);
		expect((await q.peek(ws, 0)).used).toBe(2);
		await q.release(ws, { cost: 2 });
		expect((await q.peek(ws, 0)).used).toBe(0);
	});
	test('never goes below 0 and creates nothing', async () => {
		const q = quota();
		await q.release(ws);
		expect((await q.peek(ws, 0)).used).toBe(0);
		expect(
			await servers.redis.client.exists(
				`${q.keyFor(ws)}:${Math.floor(Date.now() / 86_400_000)}`,
			),
		).toBe(false);
		await q.reserve(ws);
		await q.release(ws, { cost: 3 });
		expect((await q.peek(ws, 0)).used).toBe(0);
	});
	test('a refund of a finished window lands there, not in the new one', async () => {
		const short = bindQuota(
			servers.redis.client,
			defineQuota({
				name: 'short',
				key: (p: { ws: string }) => p.ws,
				cap: 2,
				window: 300,
			}),
		);
		const first = await short.reserve(ws, 2);
		await sleep(first.resetAfter + 20);
		const next = await short.reserve(ws);
		expect(next.period).toBe(first.period + 1);
		expect(next.used).toBe(1);
		await short.release(ws, { cost: 2, period: first.period });
		expect((await short.peek(ws, 0)).used).toBe(1);
		await short.release(ws, { period: next.period });
		expect((await short.peek(ws, 0)).used).toBe(0);
	});
	test('a bad cost or period is refused', async () => {
		const q = quota();
		expect(
			((await rejection(q.release(ws, { cost: 0 }))) as GuardError).code,
		).toBe('COST');
		expect(await rejection(q.release(ws, { period: 1.5 }))).toBeInstanceOf(
			TypeError,
		);
	});
});

describe('windows', () => {
	test('the count starts again when the window ends', async () => {
		const short = bindQuota(
			servers.redis.client,
			defineQuota({
				name: 'short',
				key: (p: { ws: string }) => p.ws,
				cap: 2,
				window: 300,
			}),
		);
		const a = await short.reserve(ws, 2);
		expect((await short.reserve(ws)).allowed).toBe(false);
		await sleep(a.resetAfter + 20);
		const b = await short.reserve(ws);
		expect(b).toMatchObject({ allowed: true, used: 1 });
	});
});

describe('reset', () => {
	test('empties the current window', async () => {
		const q = quota();
		expect(await q.reset(ws)).toBe(false);
		await q.reserve(ws, 3);
		expect(await q.reset(ws)).toBe(true);
		expect((await q.peek(ws, 0)).used).toBe(0);
	});
});

test('bindQuota checks a hand-written definition', () => {
	expect(() =>
		bindQuota(servers.redis.client, {
			name: 'x',
			key: () => 'k',
			cap: 0,
			window: 'utc-day',
		}),
	).toThrow(/bindQuota/);
});
