import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import type { IndexDescription } from 'mongodb';
import { z } from 'zod';
import { startMongo, type TestServer } from '../../test/server';
import { defineCollection } from '../definition/define-collection';
import { id } from '../definition/fields';
import { syncCollection } from './sync-collection';

let t: TestServer;

beforeAll(async () => {
	t = await startMongo();
}, 120_000);
beforeEach(() => t.reset());
afterAll(() => t?.stop());

/** One collection declaring one index, named `i`. */
const places = (index: Record<string, unknown>) =>
	defineCollection({
		name: 'places',
		schema: z.object({ _id: id() }),
		indexes: [{ ...(index as unknown as IndexDescription), name: 'i' }],
	});

const sync = async (index: Record<string, unknown>, dryRun = false) =>
	(await syncCollection(t.db, places(index), { dryRun })).indexes;

const text = { tenant: 1, title: 'text', body: 'text', rank: -1 };

describe('syncing indexes the server rewrites', () => {
	test.each([
		['a text index', { key: { title: 'text' } }],
		[
			'a text index with its options',
			{
				key: { title: 'text' },
				default_language: 'none',
				language_override: 'idioma',
				textIndexVersion: 2,
			},
		],
		['a compound text index, weighted', { key: text, weights: { title: 5 } }],
		[
			'fields declared out of order',
			{ key: { b: 'text', A: 'text', 'a.b': 'text' } },
		],
		['a field given only a weight', { key: { a: 'text' }, weights: { b: 2 } }],
		['a wildcard text index', { key: { '$**': 'text' }, weights: { a: 3 } }],
		['a 2dsphere index', { key: { at: '2dsphere' } }],
		[
			'a compound 2dsphere index with a version',
			{
				key: { tenant: 1, at: '2dsphere' },
				sparse: true,
				'2dsphereIndexVersion': 3,
			},
		],
		['a 2d index', { key: { at: '2d' }, bits: 24, min: -90, max: 90 }],
	])('%s is left alone by a second run', async (_case, index) => {
		expect((await sync(index)).created).toEqual(['i']);
		for (const dryRun of [true, false]) {
			expect(await sync(index, dryRun)).toMatchObject({
				created: [],
				recreated: [],
				unchanged: ['i'],
			});
		}
	});

	test.each([
		[
			'a field added',
			{
				key: { tenant: 1, title: 'text', body: 'text', tags: 'text', rank: -1 },
			},
		],
		['a field removed', { key: { tenant: 1, title: 'text', rank: -1 } }],
		['another weight', { key: text, weights: { title: 5 } }],
		['another default language', { key: text, default_language: 'french' }],
		['another override field', { key: text, language_override: 'idioma' }],
		['another version', { key: text, textIndexVersion: 2 }],
		[
			'another prefix',
			{ key: { owner: 1, title: 'text', body: 'text', rank: -1 } },
		],
		[
			'another suffix direction',
			{ key: { tenant: 1, title: 'text', body: 'text', rank: 1 } },
		],
	])('%s rebuilds a text index once', async (_change, index) => {
		await sync({ key: text });
		expect((await sync(index)).recreated).toEqual(['i']);
		expect((await sync(index)).unchanged).toEqual(['i']);
	});

	test('another 2dsphere version rebuilds the index once', async () => {
		const at = { key: { at: '2dsphere' } };
		await sync(at);
		// 2 is the default of no supported server (3 on 8.0, 4 on 9.0).
		const older = { ...at, '2dsphereIndexVersion': 2 };
		expect((await sync(older)).recreated).toEqual(['i']);
		expect((await sync(older)).unchanged).toEqual(['i']);
	});
});
