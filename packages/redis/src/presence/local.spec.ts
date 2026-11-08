import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import * as presence from '../../test/wiring/presence';
import { definePresence } from './define-presence';
import { localPresence } from './local';

describe('localPresence', () => {
	test('has the surface of redis.presence, without Redis', async () => {
		const local = localPresence({ presence });
		const set = local.presence.viewers;
		const doc = { doc: 'd1' };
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
		expect((await set.list(doc)).map((m) => [m.member, m.data.color])).toEqual([
			['u1', 'red'],
			['u2', 'grey'],
		]);
		expect(await set.refresh(doc, 'u1')).toBe(true);
		expect(await set.refresh(doc, 'nobody')).toBe(false);
		expect(await set.leave(doc, 'u1')).toEqual({ changed: true });
		expect(await set.leave(doc, 'u1')).toEqual({ changed: false });
		await local.close();
		expect(await set.list(doc)).toEqual([]);
	});

	test('members lapse, and refresh keeps them', async () => {
		const set = localPresence({ presence }).presence.typists;
		await set.join('d', 'u1', { name: 'Ada' });
		await set.join('d', 'u2', { name: 'Bob' });
		await Bun.sleep(350);
		await set.refresh('d', 'u2');
		await Bun.sleep(250);
		expect((await set.list('d')).map((m) => m.member)).toEqual(['u2']);
		expect(await set.refresh('d', 'u1')).toBe(false);
	});

	test('refuses what the Redis one refuses', async () => {
		const set = localPresence({ presence }).presence.viewers;
		await expect(
			set.join({ doc: 'd' }, 'u1', { name: 1 } as never),
		).rejects.toMatchObject({
			code: 'INVALID',
		});
		await expect(
			set.join({ doc: 'd' }, '', { name: 'A' }),
		).rejects.toBeInstanceOf(TypeError);
	});
});

describe('definePresence', () => {
	const ok = {
		name: 'x',
		key: (id: string) => id,
		ttl: '5s' as const,
		schema: z.string(),
	};

	test('freezes and marks the definition', () => {
		const d = definePresence(ok);
		expect(Object.isFrozen(d)).toBe(true);
		expect(d.presence).toBe(true);
	});

	test('refuses an empty name, a zero ttl and a malformed one', () => {
		expect(() => definePresence({ ...ok, name: '' })).toThrow('needs a name');
		expect(() => definePresence({ ...ok, ttl: 0 })).toThrow(
			'at least 1 millisecond',
		);
		expect(() => definePresence({ ...ok, ttl: '5x' as never })).toThrow(
			'duration',
		);
	});
});
