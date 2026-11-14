import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { useRedis } from '../../test/fixtures';
import { RedisError } from '../errors/redis-error';
import { bindStream } from './bind-stream';
import { defineStream } from './define-stream';

const servers = useRedis();

const log = defineStream({
	name: 'log',
	schema: z.object({ n: z.number() }),
	key: (p: { room: string }) => p.room,
	maxLen: 5,
});
const a = { room: 'a' };
const bound = () => bindStream(servers.redis.client, log);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('defineStream', () => {
	test('refuses what could never work', () => {
		const base = { name: 's', schema: z.number(), key: () => 'k' };
		expect(() => defineStream({ ...base, name: '' })).toThrow(/needs a name/);
		expect(() => defineStream({ ...base, key: undefined as never })).toThrow(
			/no key function/,
		);
		expect(() => defineStream({ ...base, maxLen: 0 })).toThrow(/maxLen of 0/);
		expect(() => defineStream({ ...base, approximate: true })).toThrow(
			/without a maxLen/,
		);
		expect(() => defineStream({ ...base, ttl: 0 })).toThrow(/ttl of 0/);
	});
	test('is frozen', () => {
		expect(Object.isFrozen(log)).toBe(true);
	});
});

describe('append', () => {
	test('gives ordered ids and keeps the key under the name', async () => {
		const s = bound();
		const first = await s.append(a, { n: 1 });
		const second = await s.append(a, { n: 2 });
		expect(first).toMatch(/^\d+-\d+$/);
		expect(
			Bun.semver.order(first.replace('-', '.'), second.replace('-', '.')),
		).toBe(-1);
		expect(s.keyFor(a)).toBe('log:a');
		expect(await servers.redis.client.send('EXISTS', ['log:a'])).toBe(1);
	});

	test('trims to maxLen on every append, keeping the newest', async () => {
		const s = bound();
		for (let n = 1; n <= 8; n++) await s.append(a, { n });
		expect(await s.length(a)).toBe(5);
		const kept = await s.range(a);
		expect(kept.map((e) => e.data.n)).toEqual([4, 5, 6, 7, 8]);
	});

	test('refuses an entry the schema refuses, and sends nothing', async () => {
		const s = bound();
		const error = await s.append(a, { n: 'x' } as never).catch((e) => e);
		expect(error).toBeInstanceOf(RedisError);
		expect((error as RedisError).code).toBe('INVALID');
		expect(await s.length(a)).toBe(0);
	});

	test('applies the ttl in the same step', async () => {
		const timed = defineStream({
			name: 'timed',
			schema: z.number(),
			key: (p: string) => p,
			ttl: '1h',
		});
		const s = bindStream(servers.redis.client, timed);
		await s.append('x', 1);
		const ms = Number(await servers.redis.client.send('PTTL', ['timed:x']));
		expect(ms).toBeGreaterThan(3_000_000);
		expect(ms).toBeLessThanOrEqual(3_600_000);
	});

	test('approximate trimming still bounds from below', async () => {
		const loose = defineStream({
			name: 'loose',
			schema: z.number(),
			key: (p: string) => p,
			maxLen: 3,
			approximate: true,
		});
		const s = bindStream(servers.redis.client, loose);
		for (let n = 0; n < 10; n++) await s.append('x', n);
		expect(await s.length('x')).toBeGreaterThanOrEqual(3);
	});
});

describe('range', () => {
	test('bounds, count, exclusive bounds and reverse', async () => {
		const s = bound();
		const ids: string[] = [];
		for (let n = 1; n <= 5; n++) ids.push(await s.append(a, { n }));
		const [, b, c, d] = ids as [string, string, string, string, string];
		expect((await s.range(a, { from: b, to: d })).map((e) => e.data.n)).toEqual(
			[2, 3, 4],
		);
		expect(
			(await s.range(a, { from: `(${b}`, to: `(${d}` })).map((e) => e.data.n),
		).toEqual([3]);
		expect((await s.range(a, { count: 2 })).map((e) => e.data.n)).toEqual([
			1, 2,
		]);
		expect(
			(await s.range(a, { from: b, to: d, reverse: true })).map(
				(e) => e.data.n,
			),
		).toEqual([4, 3, 2]);
		expect((await s.range(a, { reverse: true, count: 1 }))[0]?.id).toBe(ids[4]);
		expect((await s.range(a, { from: c, to: c }))[0]?.data).toEqual({ n: 3 });
	});

	test('a missing stream is empty', async () => {
		expect(await bound().range({ room: 'nobody' })).toEqual([]);
	});

	test('refuses a stored entry the schema refuses', async () => {
		await servers.redis.client.send('XADD', ['log:bad', '*', 'd', '{"n":"x"}']);
		const error = await bound()
			.range({ room: 'bad' })
			.catch((e) => e);
		expect((error as RedisError).code).toBe('INVALID');
	});
});

describe('read', () => {
	test('returns entries after an id without blocking', async () => {
		const s = bound();
		const first = await s.append(a, { n: 1 });
		await s.append(a, { n: 2 });
		expect((await s.read(a, { after: '0' })).map((e) => e.data.n)).toEqual([
			1, 2,
		]);
		expect((await s.read(a, { after: first })).map((e) => e.data.n)).toEqual([
			2,
		]);
		expect(await s.read(a, { after: '0', count: 1 })).toHaveLength(1);
		expect(await s.read({ room: 'none' }, { after: '0' })).toEqual([]);
	});

	test('a blocking read wakes on an append', async () => {
		const s = bound();
		const pending = s.read(a, { after: '$', block: '5s' });
		await sleep(100);
		const started = performance.now();
		await s.append(a, { n: 9 });
		const entries = await pending;
		expect(entries.map((e) => e.data.n)).toEqual([9]);
		expect(performance.now() - started).toBeLessThan(1000);
		// the shared client was never blocked
		expect(await s.length(a)).toBe(1);
	});

	test('a blocking read times out cleanly with []', async () => {
		const started = performance.now();
		expect(await bound().read(a, { after: '$', block: 150 })).toEqual([]);
		expect(performance.now() - started).toBeGreaterThanOrEqual(100);
	});

	test('refuses what could never work', async () => {
		const s = bound();
		await expect(s.read(a, { after: '' })).rejects.toThrow(TypeError);
		await expect(s.read(a, { after: '0', block: 0 })).rejects.toThrow(
			/at least 1/,
		);
		await expect(s.read(a, { after: '0', count: 0 })).rejects.toThrow(
			TypeError,
		);
	});
});

describe('follow', () => {
	test('replays from the start then follows, without gap or duplicate', async () => {
		const s = bound();
		await s.append(a, { n: 1 });
		await s.append(a, { n: 2 });
		const controller = new AbortController();
		const seen: number[] = [];
		const done = (async () => {
			for await (const entry of s.follow(a, {
				after: '0',
				count: 1,
				signal: controller.signal,
			})) {
				seen.push(entry.data.n);
				if (seen.length === 5) controller.abort();
			}
		})();
		await sleep(100);
		await s.append(a, { n: 3 });
		await s.append(a, { n: 4 });
		await sleep(50);
		await s.append(a, { n: 5 });
		await done;
		expect(seen).toEqual([1, 2, 3, 4, 5]);
	});

	test('$ follows only what is new, and abort ends a pending wait', async () => {
		const s = bound();
		await s.append(a, { n: 1 });
		const controller = new AbortController();
		const seen: number[] = [];
		const done = (async () => {
			for await (const entry of s.follow(a, {
				after: '$',
				signal: controller.signal,
			})) {
				seen.push(entry.data.n);
			}
		})();
		await sleep(100);
		await s.append(a, { n: 2 });
		await sleep(100);
		const started = performance.now();
		controller.abort();
		await done;
		expect(performance.now() - started).toBeLessThan(1000);
		expect(seen).toEqual([2]);
	});

	test('leaving the loop gives the connection back', async () => {
		const s = bound();
		await s.append(a, { n: 1 });
		for await (const entry of s.follow(a, { after: '0' })) {
			expect(entry.data.n).toBe(1);
			break;
		}
		expect(await s.length(a)).toBe(1);
	});
});

describe('trim, expire, length, delete', () => {
	test('trims by length and by id', async () => {
		const loose = defineStream({
			name: 'free',
			schema: z.number(),
			key: (p: string) => p,
		});
		const s = bindStream(servers.redis.client, loose);
		const ids: string[] = [];
		for (let n = 0; n < 6; n++) ids.push(await s.append('x', n));
		expect(await s.trim('x', { maxLen: 4 })).toBe(2);
		expect(await s.trim('x', { minId: ids[3] as string })).toBe(1);
		expect((await s.range('x')).map((e) => e.data)).toEqual([3, 4, 5]);
		await expect(s.trim('x')).rejects.toThrow(/give maxLen or minId/);
	});

	test('trim defaults to the definition maxLen', async () => {
		const s = bound();
		for (let n = 0; n < 3; n++) await s.append(a, { n });
		expect(await s.trim(a)).toBe(0);
	});

	test('expire sets a deadline the stream then lapses at', async () => {
		const s = bound();
		await s.append(a, { n: 1 });
		expect(await s.expire(a, 100)).toBe(true);
		await sleep(250);
		expect(await s.length(a)).toBe(0);
		expect(await s.range(a)).toEqual([]);
		expect(await s.expire(a, 100)).toBe(false);
		await expect(s.expire(a, 0)).rejects.toThrow(/at least 1/);
	});

	test('delete says whether something was there', async () => {
		const s = bound();
		await s.append(a, { n: 1 });
		expect(await s.delete(a)).toBe(true);
		expect(await s.delete(a)).toBe(false);
	});
});
