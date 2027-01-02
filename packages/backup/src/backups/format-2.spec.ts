import { describe, expect, test } from 'bun:test';
import { readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { bytes, memorySource, streamOf } from '../../test/fixtures';
import { format2Repository } from '../../test/format-2';
import { rejection } from '../../test/rejection';
import type { BackupError } from '../errors/backup-error';
import type { BackupSource } from '../source/types';

const t = format2Repository();

const code = async (promise: Promise<unknown>) =>
	((await rejection(promise)) as BackupError).code;

describe('create and restore, format 2', () => {
	test('writes holders, and restores through them', async () => {
		const a = await t.backup({ a: 'one' });
		const b = await t.backup({ a: 'one', b: 'two' });
		const c = await t.backup({ a: 'one', b: 'two', c: 'three' });
		const manifest = await t.manifest(c);
		expect(manifest.format).toBe('nxgt-backup/2');
		expect(manifest.holders).toEqual([
			{ id: a, sha256: await t.digest(t.path(a, 'manifest.json')) },
			{ id: b, sha256: await t.digest(t.path(b, 'manifest.json')) },
		]);
		expect(await t.restored(c)).toEqual({ a: 'one', b: 'two', c: 'three' });
		const verified = await t
			.bound()
			.verify(c, { identities: [t.keys().identity] });
		expect(verified.chain).toEqual([c, b, a]);
		expect((await t.bound().list()).backups.map((x) => x.format)).toEqual([
			2, 2, 2,
		]);
	});

	test('past maxHolders, the smallest holder’s entries are stored again', async () => {
		const options = { maxHolders: 1 };
		const a = await t.backup({ a: 'a long first entry' }, options);
		const b = await t.backup({ a: 'a long first entry', b: 'b' }, options);
		const c = await t.backup(
			{ a: 'a long first entry', b: 'b', c: 'c' },
			options,
		);
		expect(
			(await t.manifest(c)).holders.map((h: { id: string }) => h.id),
		).toEqual([a]);
		expect(b).not.toBe(a);
		expect(await t.restored(c)).toEqual({
			a: 'a long first entry',
			b: 'b',
			c: 'c',
		});
	});

	test('an entry that cannot be read again keeps its pointer', async () => {
		const options = { maxHolders: 1 };
		const keys = () => [t.keys().identity] as [string];
		const source = (fails: boolean, names: string[]): BackupSource => ({
			kind: 'memory',
			async *entries() {
				for (const name of names) {
					yield {
						name,
						fingerprint: 'same',
						open: () => {
							if (fails && name === 'b') throw new Error('gone');
							return streamOf(name === 'a' ? 'a long first entry' : name);
						},
					};
				}
			},
		});
		const chained = () => ({
			kind: 'incremental' as const,
			identities: keys(),
		});
		const a = await t.bound(options).create(source(false, ['a']));
		const b = await t
			.bound(options)
			.create(source(false, ['a', 'b']), chained());
		const c = await t
			.bound(options)
			.create(source(true, ['a', 'b', 'c']), chained());
		expect((await t.manifest(c.id)).holders).toHaveLength(2);
		expect(await t.restored(c.id)).toEqual({
			a: 'a long first entry',
			b: 'b',
			c: 'c',
		});
		expect([a.id, b.id]).toHaveLength(2);
	});

	test('a source out of byte order is refused, nothing written', async () => {
		const error = await rejection(
			t.bound().create(memorySource({ b: '2', a: '1' })),
		);
		expect(error).toBeInstanceOf(TypeError);
		expect((await t.bound().list()).backups).toEqual([]);
	});

	test('orders by UTF-8 bytes, not UTF-16 code units', async () => {
		const files = { '！': 'fullwidth', '😀': 'emoji' };
		const id = await t.backup(files);
		expect(await t.restored(id)).toEqual(files);
	});

	test('the first format 2 backup after format 1 is a full one', async () => {
		const one = t.bound({ format: 1 });
		await one.create(memorySource({ a: 'one' }));
		expect(
			await code(
				t.bound().create(memorySource({ a: 'one' }), {
					kind: 'incremental',
					identities: [t.keys().identity],
				}),
			),
		).toBe('NOT_FOUND');
		await t.bound().create(memorySource({ a: 'one' }));
		expect((await t.bound().list()).backups.map((x) => x.format)).toEqual([
			1, 2,
		]);
	});

	test('a format 1 create never builds on format 2', async () => {
		await t.backup({ a: 'one' });
		expect(
			await code(
				t.bound({ format: 1 }).create(memorySource({ a: 'one' }), {
					kind: 'incremental',
					identities: [t.keys().identity],
				}),
			),
		).toBe('NOT_FOUND');
	});

	test('refuses options that are not one', () => {
		expect(() => t.bound({ format: 3 as 2 })).toThrow(TypeError);
		expect(() => t.bound({ maxHolders: 0 })).toThrow(TypeError);
		expect(() => t.bound({ maxHolders: 1001 })).toThrow(TypeError);
	});
});

describe('light verify', () => {
	/** An old object in `a`, then `b` with its own. */
	async function two(): Promise<[string, string]> {
		const a = await t.bound().create(memorySource({ a: 'x'.repeat(100) }));
		const b = await t.backup({
			a: 'x'.repeat(100),
			b: new TextDecoder('latin1').decode(bytes(100)),
		});
		return [a.id, b];
	}
	const light = (id: string, rotation?: { slot: number; of: number }) =>
		t.bound().verify(id, { depth: 'light', rotation });
	const flip = async (file: string) => {
		const held = new Uint8Array(await readFile(file));
		held[held.length - 1] = (held.at(-1) as number) ^ 1;
		await writeFile(file, held);
	};

	test('passes a whole backup, reading no key', async () => {
		const [a, b] = await two();
		const verified = await light(b);
		expect(verified).toMatchObject({ chain: [b, a], decrypted: false });
		expect(verified.objects).toBe(4);
	});

	const damage: [string, (a: string, b: string) => Promise<void>][] = [
		['an old object deleted', (a) => rm(t.path(a, '0.age'))],
		['an old object truncated', (a) => truncate(t.path(a, '0.age'), 3)],
		['an own object altered', (_, b) => flip(t.path(b, '0.age'))],
		['an old catalog altered', (a) => flip(t.path(a, 'catalog.age'))],
		['an old object altered', (a) => flip(t.path(a, '0.age'))],
		[
			'a holder manifest altered',
			(a) => t.rewrite(a, (m) => ({ ...m, kind: 'incremental' })),
		],
		['a holder manifest gone', (a) => rm(t.path(a, 'manifest.json'))],
	];
	for (const [what, harm] of damage) {
		test(`catches ${what}`, async () => {
			const [a, b] = await two();
			await harm(a, b);
			expect(['INTEGRITY', 'NOT_FOUND']).toContain(
				(await code(light(b))) as string,
			);
		});
	}

	test('reads an old object in its turn of the rotation only', async () => {
		const [a, b] = await two();
		const manifest = await t.manifest(a);
		const turn =
			Number.parseInt(manifest.objects[0].sha256.slice(0, 8), 16) % 2;
		await flip(t.path(a, '0.age'));
		expect((await light(b, { slot: 1 - turn, of: 2 })).id).toBe(b);
		expect(await code(light(b, { slot: turn, of: 2 }))).toBe('INTEGRITY');
	});

	test('reads everything where sizes cannot be listed', async () => {
		const [a, b] = await two();
		await flip(t.path(a, '0.age'));
		const { listSized: _, ...repository } = t.local();
		const turn = Number.parseInt(
			(await t.manifest(a)).objects[0].sha256.slice(0, 8),
			16,
		);
		expect(
			await code(
				t.bound({}, repository).verify(b, {
					depth: 'light',
					rotation: { slot: 1 - (turn % 2), of: 2 },
				}),
			),
		).toBe('INTEGRITY');
	});

	test('refuses keys, and a rotation that is not one', async () => {
		const [, b] = await two();
		for (const options of [
			{ depth: 'light', identities: [t.keys().identity] },
			{ rotation: { slot: 0, of: 1 } },
			{ depth: 'light', rotation: { slot: 2, of: 2 } },
			{ depth: 'light', rotation: { slot: 0, of: 0 } },
			{ depth: 'quick' as 'light' },
		] as const) {
			const error = await rejection(t.bound().verify(b, options));
			expect(error).toBeInstanceOf(TypeError);
		}
	});
});
