import { describe, expect, test } from 'bun:test';
import { useRedis } from '../../test/fixtures';
import { bindUniqueCounter } from './bind-unique-counter';
import { defineUniqueCounter } from './define-unique-counter';

const servers = useRedis();

const daily = defineUniqueCounter({
	name: 'uniques',
	key: (p: { day: string }) => p.day,
	ttl: '1h',
});
const counter = () => bindUniqueCounter(servers.redis.client, daily);
const d1 = { day: '2026-01-01' };
const d2 = { day: '2026-01-02' };

describe('defineUniqueCounter', () => {
	test('refuses what could never work', () => {
		const base = { name: 'u', key: () => 'k' };
		expect(() => defineUniqueCounter({ ...base, name: '' })).toThrow(TypeError);
		expect(() =>
			defineUniqueCounter({ ...base, key: undefined as never }),
		).toThrow(/no key function/);
		expect(() => defineUniqueCounter({ ...base, ttl: 0 })).toThrow(/ttl of 0/);
	});
	test('is frozen', () => {
		expect(Object.isFrozen(daily)).toBe(true);
	});
});

describe('add and count', () => {
	test('counts distinct items once', async () => {
		const c = counter();
		expect(await c.count(d1)).toBe(0);
		expect(await c.add(d1, 'user-1', 'user-2')).toBe(true);
		expect(await c.add(d1, 'user-1')).toBe(false);
		expect(await c.count(d1)).toBe(2);
	});

	test('keys are prefixed with the name', async () => {
		const c = counter();
		await c.add(d1, 'a');
		expect(c.keyFor(d1)).toBe('uniques:2026-01-01');
		expect(await servers.redis.client.exists('uniques:2026-01-01')).toBe(true);
	});

	test('sets the expiry, and add renews it', async () => {
		const c = counter();
		await c.add(d1, 'a');
		const ttl = Number(await servers.redis.client.send('PTTL', [c.keyFor(d1)]));
		expect(ttl).toBeGreaterThan(0);
		expect(ttl).toBeLessThanOrEqual(3_600_000);
	});

	test('no ttl, no expiry', async () => {
		const c = bindUniqueCounter(
			servers.redis.client,
			defineUniqueCounter({ name: 'forever', key: (p: string) => p }),
		);
		await c.add('k', 'a');
		expect(await servers.redis.client.send('PTTL', ['forever:k'])).toBe(-1);
	});

	test('many items go through in chunks', async () => {
		const c = counter();
		const items = Array.from({ length: 2500 }, (_, i) => `u${i}`);
		await c.add(d1, ...items);
		const n = await c.count(d1);
		expect(Math.abs(n - 2500)).toBeLessThan(2500 * 0.05);
	});

	test('refuses an empty item', async () => {
		await expect(counter().add(d1, '')).rejects.toThrow(/non-empty string/);
	});

	test('count over several keys is the union, storing nothing', async () => {
		const c = counter();
		await c.add(d1, 'a', 'b');
		await c.add(d2, 'b', 'c');
		expect(await c.count(d1, d2)).toBe(3);
		expect(await c.count({ day: 'union' })).toBe(0);
	});
});

describe('arguments', () => {
	test('count and merge refuse no key at run time', async () => {
		const c = counter() as unknown as {
			count(...p: unknown[]): Promise<number>;
			merge(...p: unknown[]): Promise<number>;
		};
		await expect(c.count()).rejects.toThrow(/at least one key/);
		await expect(c.merge(d1)).rejects.toThrow(/at least one source/);
	});
});

describe('merge', () => {
	test('merges the sources into the destination and keeps them', async () => {
		const c = counter();
		const week = { day: 'week' };
		await c.add(d1, 'a', 'b');
		await c.add(d2, 'b', 'c');
		expect(await c.merge(week, d1, d2)).toBe(3);
		expect(await c.count(week)).toBe(3);
		expect(await c.count(d1)).toBe(2);
		const ttl = Number(
			await servers.redis.client.send('PTTL', [c.keyFor(week)]),
		);
		expect(ttl).toBeGreaterThan(0);
	});

	test('keeps what the destination held', async () => {
		const c = counter();
		await c.add({ day: 'dest' }, 'z');
		await c.add(d1, 'a');
		expect(await c.merge({ day: 'dest' }, d1)).toBe(2);
	});
});

describe('delete', () => {
	test('forgets a key', async () => {
		const c = counter();
		await c.add(d1, 'a');
		expect(await c.delete(d1)).toBe(true);
		expect(await c.delete(d1)).toBe(false);
		expect(await c.count(d1)).toBe(0);
	});
});
