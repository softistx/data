import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import type { CollationOptions, IndexDescription } from 'mongodb';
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

const french: CollationOptions = { locale: 'fr', strength: 2 };

/** One collection declaring one index, named `i`. */
const places = (index: Record<string, unknown>, collation?: CollationOptions) =>
	defineCollection({
		name: 'places',
		schema: z.object({ _id: id() }),
		...(collation ? { options: { collation } } : {}),
		indexes: [{ ...(index as unknown as IndexDescription), name: 'i' }],
	});

const sync = async (
	index: Record<string, unknown>,
	collation?: CollationOptions,
	dryRun = false,
) => (await syncCollection(t.db, places(index, collation), { dryRun })).indexes;

const key = { title: 1 };
const simple = { locale: 'simple' };

describe('indexes of a collection with a default collation', () => {
	test.each([
		['an index naming none', { key }],
		['a unique compound index', { key: { tenant: 1, title: 1 }, unique: true }],
		['a 2dsphere index', { key: { at: '2dsphere' } }],
		['an index naming the same one', { key, collation: french }],
		['an index naming another one', { key, collation: { locale: 'en' } }],
		['an index opting out', { key, collation: simple }],
		[
			'a text index, which must opt out',
			{ key: { title: 'text' }, collation: simple },
		],
	])('%s is left alone by a second run', async (_case, index) => {
		expect((await sync(index, french)).created).toEqual(['i']);
		for (const dryRun of [true, false]) {
			expect(await sync(index, french, dryRun)).toMatchObject({
				created: [],
				recreated: [],
				unchanged: ['i'],
			});
		}
	});

	test.each([
		['inherited to another', { key }, { key, collation: { locale: 'en' } }],
		['inherited to opted out', { key }, { key, collation: simple }],
		['opted out to inherited', { key, collation: simple }, { key }],
		[
			'another strength',
			{ key },
			{ key, collation: { locale: 'fr', strength: 3 } },
		],
	])('%s rebuilds the index once', async (_change, before, after) => {
		await sync(before, french);
		expect((await sync(after, french)).recreated).toEqual(['i']);
		expect((await sync(after, french)).unchanged).toEqual(['i']);
	});
});

describe('indexes of a collection with no default collation', () => {
	test.each([
		['an index naming none', { key }],
		['an index naming simple', { key, collation: simple }],
		['an index naming one', { key, collation: french }],
	])('%s is left alone by a second run', async (_case, index) => {
		expect((await sync(index)).created).toEqual(['i']);
		expect((await sync(index)).unchanged).toEqual(['i']);
	});

	test('a collation added or removed rebuilds the index', async () => {
		await sync({ key });
		expect((await sync({ key, collation: french })).recreated).toEqual(['i']);
		expect((await sync({ key })).recreated).toEqual(['i']);
		expect((await sync({ key })).unchanged).toEqual(['i']);
	});
});
