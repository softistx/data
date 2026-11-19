import { describe, expect, test } from 'bun:test';
import { useRedis } from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import { RedisError } from '../errors/redis-error';
import { bindRawCache, defineRawCache } from './raw-cache';

const servers = useRedis();
const pages = defineRawCache({ name: 'page' });
const bound = () => bindRawCache(servers.redis.client, pages);

describe('defineRawCache', () => {
	test('refuses a cache with no name, which would key on nothing', () => {
		expect(() => defineRawCache({ name: '' })).toThrow('needs a name');
	});

	test('is frozen, so a definition cannot drift after it is shared', () => {
		expect(Object.isFrozen(pages)).toBe(true);
	});
});

describe('a bound raw cache', () => {
	test('keys under the definition’s name', () => {
		expect(bound().keyFor('home')).toBe('page:home');
	});

	test('stores a string untouched, and a miss is undefined', async () => {
		const cache = bound();
		expect(await cache.get('home')).toBeUndefined();
		await cache.set('home', '{"not":"parsed"}');
		expect(await cache.get('home')).toBe('{"not":"parsed"}');
		expect(await servers.redis.client.get('page:home')).toBe(
			'{"not":"parsed"}',
		);
	});

	test('reads a plain string written by someone else, and keeps the empty one', async () => {
		await servers.redis.client.set('page:legacy', 'plain text');
		expect(await bound().get('legacy')).toBe('plain text');
		await bound().set('empty', '');
		expect(await bound().get('empty')).toBe('');
	});

	test('expires after ttlMs milliseconds, with millisecond precision', async () => {
		const cache = bound();
		await cache.set('short', 'v', { ttlMs: 1500 });
		const pttl = await servers.redis.client.pttl('page:short');
		expect(pttl).toBeGreaterThan(1000);
		expect(pttl).toBeLessThanOrEqual(1500);
		await cache.set('tiny', 'v', { ttlMs: 150 });
		expect(await cache.get('tiny')).toBe('v');
		await Bun.sleep(300);
		expect(await cache.get('tiny')).toBeUndefined();
	});

	test('without ttlMs the entry never expires, and clears an earlier expiry', async () => {
		const cache = bound();
		await cache.set('forever', 'v');
		expect(await servers.redis.client.pttl('page:forever')).toBe(-1);
		await cache.set('later', 'v', { ttlMs: 5000 });
		await cache.set('later', 'w');
		expect(await servers.redis.client.pttl('page:later')).toBe(-1);
		expect(await cache.get('later')).toBe('w');
	});

	test('treats ttlMs: undefined as left out, so no expiry', async () => {
		const cache = bound();
		await cache.set('maybe', 'v', { ttlMs: undefined });
		expect(await servers.redis.client.pttl('page:maybe')).toBe(-1);
	});

	test('refuses a ttlMs that is not a positive whole number, and writes nothing', async () => {
		const cache = bound();
		for (const ttlMs of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			const error = await rejection(cache.set('bad', 'v', { ttlMs }));
			expect(error).toBeInstanceOf(RedisError);
			expect((error as RedisError).code).toBe('INVALID');
		}
		expect(await cache.get('bad')).toBeUndefined();
	});

	test('forgets, and says whether anything was there', async () => {
		const cache = bound();
		expect(await cache.delete('home')).toBe(false);
		await cache.set('home', 'v');
		expect(await cache.delete('home')).toBe(true);
		expect(await cache.get('home')).toBeUndefined();
	});
});
