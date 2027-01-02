import { describe, expect, test } from 'bun:test';
import { catalogLines, readCatalog2 } from './catalog-2';
import { newBackupId, timeOfId } from './ids';
import {
	type Manifest2,
	readManifest2,
	serializeManifest2,
} from './manifest-2';

const old = newBackupId(new Date('2027-01-01T00:00:00.000Z'));
const id = newBackupId(new Date('2027-01-02T00:00:00.000Z'));
const sha = 'a'.repeat(64);

const manifest: Manifest2 = {
	format: 'nxgt-backup/2',
	backup: 'app',
	id,
	createdAt: timeOfId(id).toISOString(),
	kind: 'incremental',
	parent: old,
	holders: [{ id: old, sha256: sha }],
	recipients: ['age1x'],
	compression: 'zstd',
	catalog: { key: 'catalog.age', size: 1, sha256: sha },
	objects: [{ key: '0.age', size: 1, sha256: sha }],
};

const read = (value: unknown, text = `${JSON.stringify(value)}\n`) =>
	readManifest2(value as Record<string, unknown>, text);

describe('manifest 2', () => {
	test('reads what it writes', () => {
		expect(read(manifest, serializeManifest2(manifest))).toEqual(manifest);
	});

	const [object] = manifest.objects;
	const [holder] = manifest.holders;
	const refused: [string, unknown, string?][] = [
		['other bytes', manifest, JSON.stringify(manifest, null, 2)],
		['an unknown field', { ...manifest, more: 1 }],
		['keys out of order', manifest],
		[
			'a createdAt not of its id',
			{ ...manifest, createdAt: '2027-01-03T00:00:00.000Z' },
		],
		['a holder not older', { ...manifest, holders: [{ id, sha256: sha }] }],
		['a holder twice', { ...manifest, holders: [holder, holder] }],
		['a holder without digest', { ...manifest, holders: [{ id: old }] }],
		['a full one with holders', { ...manifest, kind: 'full', parent: null }],
		['no recipient', { ...manifest, recipients: [] }],
		['an object twice', { ...manifest, objects: [object, object] }],
		[
			'an object elsewhere',
			{ ...manifest, objects: [{ ...object, key: '../0.age' }] },
		],
	];
	for (const [what, value, text] of refused) {
		test(`refuses ${what}`, () => {
			const given =
				what === 'keys out of order'
					? Object.fromEntries(Object.entries(manifest).reverse())
					: value;
			expect(typeof read(given, text)).toBe('string');
		});
	}
});

describe('catalog 2', () => {
	const own = { name: 'a', object: '0.age', size: 1, sha256: sha };
	const held = { name: 'b', object: '0.age', in: old, size: 2, sha256: sha };
	const text = (entries: object[]) =>
		catalogLines(
			{ backup: 'app', id, source: { kind: 'memory' } },
			entries as never,
			{ omitted: { vanished: 0, unreadable: 0 } },
		).join('');
	const reading = (value: string) => readCatalog2(value, manifest);

	test('reads what it writes', () => {
		expect(reading(text([own, held]))).toMatchObject({ entries: [own, held] });
	});

	const refused: [string, string][] = [
		['no final newline', text([own, held]).trimEnd()],
		['no footer', `${text([own, held]).split('\n').slice(0, 3).join('\n')}\n`],
		['names out of order', text([held, own])],
		['a name twice', text([own, { ...held, name: 'a' }])],
		['a holder not in the manifest', text([own, { ...held, in: id }])],
		['a holder not used', text([own])],
		['an object not listed', text([{ ...own, object: '1.age' }, held])],
		['an unknown field', text([{ ...own, more: 1 }, held])],
		['a member on a plain object', text([{ ...own, member: 0 }, held])],
		['a pack without member', text([own, { ...held, object: '1.tar.age' }])],
		['a size that is none', text([{ ...own, size: -1 }, held])],
		['attributes not strings', text([{ ...own, attributes: { a: 1 } }, held])],
		[
			'attributes unsorted',
			text([{ ...own, attributes: { b: '', a: '' } }, held]),
		],
		['wrong totals', text([own, held]).replace('"entries":2', '"entries":3')],
		['another backup', text([own, held]).replace('"app"', '"other"')],
	];
	for (const [what, value] of refused) {
		test(`refuses ${what}`, () => {
			expect(typeof reading(value)).toBe('string');
		});
	}
});
