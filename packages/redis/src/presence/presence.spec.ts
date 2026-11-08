import { describe, expect, test } from 'bun:test';
import { useRedis } from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import * as presence from '../../test/wiring/presence';
import { RedisError } from '../errors/redis-error';
import { defineRedis } from '../wiring/config/define-redis';
import { openRedis } from '../wiring/open-redis';
import { bindPresence } from './bind-presence';

const servers = useRedis();
const doc = { doc: 'd1' };
const viewers = () => bindPresence(servers.redis.client, presence.viewers);

describe('a bound presence', () => {
	test('joins, lists with the schema default, and says what changed', async () => {
		const set = viewers();
		expect(await set.list(doc)).toEqual([]);
		expect(await set.join(doc, 'u1', { name: 'Ada' })).toEqual({
			changed: true,
		});
		expect(await set.join(doc, 'u1', { name: 'Ada' })).toEqual({
			changed: false,
		});
		expect(await set.join(doc, 'u1', { name: 'Ada', color: 'red' })).toEqual({
			changed: true,
		});
		await set.join(doc, 'u2', { name: 'Bob' });
		const listed = await set.list(doc);
		expect(listed.map((m) => [m.member, m.data])).toEqual([
			['u1', { name: 'Ada', color: 'red' }],
			['u2', { name: 'Bob', color: 'grey' }],
		]);
		expect(listed[0]?.expiresAt).toBeGreaterThan(Date.now());
		expect(await set.list({ doc: 'other' })).toEqual([]);
	});

	test('a member lapses on its own and is pruned by the read', async () => {
		const set = bindPresence(servers.redis.client, presence.typists);
		await set.join('d1', 'u1', { name: 'Ada' });
		await set.join('d1', 'u2', { name: 'Bob' }, { ttl: '10s' });
		expect((await set.list('d1')).length).toBe(2);
		await Bun.sleep(700);
		expect((await set.list('d1')).map((m) => m.member)).toEqual(['u2']);
		const client = servers.redis.client;
		// the lapsed member's data is gone too, not just its score
		expect(await client.hlen('{typists:d1}:h')).toBe(1);
	});

	test('refresh restarts the ttl, and says false for a lapsed member', async () => {
		const set = bindPresence(servers.redis.client, presence.typists);
		expect(await set.refresh('d1', 'u1')).toBe(false);
		await set.join('d1', 'u1', { name: 'Ada' });
		await Bun.sleep(350);
		expect(await set.refresh('d1', 'u1')).toBe(true);
		await Bun.sleep(350);
		expect((await set.list('d1')).length).toBe(1);
		await Bun.sleep(400);
		expect(await set.refresh('d1', 'u1')).toBe(false);
		expect(await set.list('d1')).toEqual([]);
	});

	test('leave removes, and says whether the member was there', async () => {
		const set = viewers();
		await set.join(doc, 'u1', { name: 'Ada' });
		expect(await set.leave(doc, 'u1')).toEqual({ changed: true });
		expect(await set.leave(doc, 'u1')).toEqual({ changed: false });
		expect(await set.list(doc)).toEqual([]);
	});

	test('leaves nothing behind once the set is empty or lapsed', async () => {
		const set = bindPresence(servers.redis.client, presence.typists);
		await set.join('d1', 'u1', { name: 'Ada' });
		await set.leave('d1', 'u1');
		expect(await servers.redis.client.keys('*')).toEqual([]);
		await set.join('d1', 'u1', { name: 'Ada' });
		const ttl = await servers.redis.client.pttl('{typists:d1}:z');
		expect(ttl).toBeGreaterThan(0);
		expect(ttl).toBeLessThanOrEqual(500);
	});

	test('refuses data off the schema, an empty member and a zero ttl', async () => {
		const set = viewers();
		const invalid = await rejection(set.join(doc, 'u1', { name: 1 } as never));
		expect(invalid).toBeInstanceOf(RedisError);
		expect((invalid as RedisError).code).toBe('INVALID');
		expect(await rejection(set.join(doc, '', { name: 'A' }))).toBeInstanceOf(
			TypeError,
		);
		expect(
			await rejection(set.join(doc, 'u1', { name: 'A' }, { ttl: 0 })),
		).toBeInstanceOf(TypeError);
		expect(await set.list(doc)).toEqual([]);
	});

	test('leaves out a stored value that no longer matches the schema', async () => {
		const set = viewers();
		await set.join(doc, 'u1', { name: 'Ada' });
		await set.join(doc, 'u2', { name: 'Bob' });
		await servers.redis.client.hset('{viewers:d1}:h', 'u1', '{"name":3}');
		expect((await set.list(doc)).map((m) => m.member)).toEqual(['u2']);
	});

	test('holds a large set without breaking the prune', async () => {
		const set = bindPresence(servers.redis.client, presence.typists);
		await Promise.all(
			Array.from({ length: 2500 }, (_, i) =>
				set.join('big', `m${i}`, { name: 'x' }),
			),
		);
		expect((await set.list('big')).length).toBe(2500);
		await Bun.sleep(700);
		expect(await set.list('big')).toEqual([]);
	});
});

describe('a wired presence', () => {
	test('is bound under the prefix and typed by its definition', async () => {
		const redis = servers.track(
			await openRedis(
				defineRedis({ uri: servers.redis.uri, prefix: 'myapp', presence }),
			),
		);
		expect(redis.presence.viewers.keyFor(doc)).toBe('myapp:viewers:d1');
		await redis.presence.viewers.join(doc, 'u1', { name: 'Ada' });
		expect(await servers.redis.client.hlen('{myapp:viewers:d1}:h')).toBe(1);
		expect(redis.presence.viewers).toBe(
			redis.instances.default.presence.viewers,
		);
		expect(Object.keys(redis.presence).sort()).toEqual(['typists', 'viewers']);
	});

	test('refuses one name used by two presence sets', () => {
		expect(() =>
			defineRedis({
				uri: servers.redis.uri,
				presence: { a: presence.viewers, b: presence.viewers },
			}),
		).toThrow('wires the presence named "viewers" twice');
	});

	test('a presence is wired alone, and not taken for a cache', async () => {
		const redis = servers.track(
			await openRedis(defineRedis({ uri: servers.redis.uri, presence })),
		);
		expect(Object.keys(redis.cache)).toEqual([]);
	});
});
