import { describe, expect, test } from 'bun:test';
import type { Db, Document } from 'mongodb';
import { z } from 'zod';
import { rejection } from '../../test/rejection';
import { defineCollection } from '../definition/define-collection';
import { id } from '../definition/fields';
import { SearchUnavailableError } from '../errors/search-unavailable-error';
import { definitionCovers, diffSearchIndexes } from './search-diff';
import { syncCollection } from './sync-collection';

const articles = defineCollection({
	name: 'search_articles',
	schema: z.object({ _id: id(), title: z.string(), body: z.string() }),
	searchIndexes: [
		{
			name: 'articles_text',
			definition: {
				mappings: { dynamic: false, fields: { title: { type: 'string' } } },
			},
		},
		{
			name: 'articles_vec',
			type: 'vectorSearch',
			definition: {
				fields: [
					{ type: 'autoEmbed', path: 'body', model: 'voyage-4' },
					{ type: 'filter', path: 'title' },
				],
			},
		},
	],
});

type Live = Document[] | 'unavailable' | 'missing';

/** A `Db` that answers like one with (or without) mongot, and records the writes. */
function fakeDb(live: Live) {
	const calls: [string, ...unknown[]][] = [];
	const unavailable = Object.assign(new Error('SearchNotEnabled'), {
		code: 31082,
	});
	const collection = {
		indexes: async () => [{ name: '_id_', key: { _id: 1 } }],
		listSearchIndexes: () => ({
			toArray: async () => {
				if (live === 'unavailable') throw unavailable;
				return live === 'missing' ? [] : live;
			},
		}),
		createSearchIndexes: async (list: unknown) => {
			calls.push(['create', list]);
		},
		updateSearchIndex: async (name: string, definition: unknown) => {
			calls.push(['update', name, definition]);
		},
		dropSearchIndex: async (name: string) => {
			calls.push(['drop', name]);
		},
	};
	const db = {
		listCollections: () => ({
			toArray: async () => [{ name: articles.name, options: {} }],
		}),
		collection: () => collection,
		command: async () => ({}),
	} as unknown as Db;
	return { db, calls };
}

const textLive = {
	name: 'articles_text',
	type: 'search',
	// mongot adds defaults of its own.
	latestDefinition: {
		analyzer: 'lucene.standard',
		mappings: { dynamic: false, fields: { title: { type: 'string' } } },
	},
};
const vecLive = {
	name: 'articles_vec',
	type: 'vectorSearch',
	latestDefinition: {
		fields: [
			{ type: 'autoEmbed', path: 'body', model: 'voyage-4', modality: 'text' },
			{ type: 'filter', path: 'title' },
		],
	},
};

describe('defineCollection({ searchIndexes })', () => {
	test('spells the type out and freezes the list', () => {
		expect(articles.searchIndexes.map((i) => [i.name, i.type])).toEqual([
			['articles_text', 'search'],
			['articles_vec', 'vectorSearch'],
		]);
		expect(Object.isFrozen(articles.searchIndexes)).toBe(true);
	});

	test('refuses a nameless, a duplicate, a mistyped and an empty vector index', () => {
		const schema = z.object({ _id: id(), a: z.string() });
		const make = (searchIndexes: unknown) => () =>
			defineCollection({ name: 'x', schema, searchIndexes } as never);
		expect(make([{ definition: {} }])).toThrow('has no name');
		expect(
			make([
				{ name: 'a', definition: {} },
				{ name: 'a', definition: {} },
			]),
		).toThrow('twice');
		expect(make([{ name: 'a', type: 'text', definition: {} }])).toThrow(
			"'search' or 'vectorSearch'",
		);
		expect(
			make([{ name: 'a', type: 'vectorSearch', definition: { fields: [] } }]),
		).toThrow('non-empty');
	});
});

describe('diffSearchIndexes', () => {
	test('matches by name and compares only what the definition writes', () => {
		const diff = diffSearchIndexes(articles.searchIndexes, [textLive, vecLive]);
		expect(diff.unchanged).toEqual(['articles_text', 'articles_vec']);
		expect(diff.create).toEqual([]);
	});

	test('creates the missing, updates a changed definition, recreates a changed type, lists extras', () => {
		const diff = diffSearchIndexes(articles.searchIndexes, [
			{ ...textLive, latestDefinition: { mappings: { dynamic: true } } },
			{ name: 'old', type: 'search', definition: {} },
		]);
		expect(diff.update.map((i) => i.name)).toEqual(['articles_text']);
		expect(diff.create.map((i) => i.name)).toEqual(['articles_vec']);
		expect(diff.extra).toEqual(['old']);
		const retyped = diffSearchIndexes(articles.searchIndexes, [
			{ ...vecLive, name: 'articles_text' },
		]);
		expect(retyped.recreate.map((i) => i.name)).toEqual(['articles_text']);
	});

	test('reads an older mongot with no type as a search index', () => {
		const { type: _, ...legacy } = textLive;
		expect(
			diffSearchIndexes(articles.searchIndexes, [legacy]).unchanged,
		).toEqual(['articles_text']);
	});

	test('definitionCovers wants arrays element for element', () => {
		expect(definitionCovers({ a: [1, 2] }, { a: [1, 2], b: 3 })).toBe(true);
		expect(definitionCovers({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
		expect(definitionCovers({ a: [1] }, { a: [1, 2] })).toBe(false);
		expect(definitionCovers({ a: { b: 1 } }, { a: 1 })).toBe(false);
	});
});

describe('syncCollection with search indexes', () => {
	test('creates the missing indexes', async () => {
		const { db, calls } = fakeDb('missing');
		const report = await syncCollection(db, articles);
		expect(report.searchIndexes).toEqual({
			created: ['articles_text', 'articles_vec'],
			updated: [],
			recreated: [],
			dropped: [],
			unchanged: [],
			unavailable: false,
		});
		expect(calls).toEqual([
			[
				'create',
				[
					{
						name: 'articles_text',
						type: 'search',
						definition: articles.searchIndexes[0]?.definition,
					},
					{
						name: 'articles_vec',
						type: 'vectorSearch',
						definition: articles.searchIndexes[1]?.definition,
					},
				],
			],
		]);
	});

	test('a second run sends nothing', async () => {
		const { db, calls } = fakeDb([textLive, vecLive]);
		const report = await syncCollection(db, articles);
		expect(report.searchIndexes.unchanged).toEqual([
			'articles_text',
			'articles_vec',
		]);
		expect(calls).toEqual([]);
	});

	test('updates a changed definition in place, never dropping it', async () => {
		const { db, calls } = fakeDb([
			{ ...textLive, latestDefinition: { mappings: { dynamic: true } } },
			vecLive,
		]);
		const report = await syncCollection(db, articles);
		expect(report.searchIndexes.updated).toEqual(['articles_text']);
		expect(calls).toEqual([
			['update', 'articles_text', articles.searchIndexes[0]?.definition],
		]);
	});

	test('drops what no definition names only when asked', async () => {
		const extra = { name: 'old', type: 'search', definition: {} };
		const kept = fakeDb([textLive, vecLive, extra]);
		expect(
			(await syncCollection(kept.db, articles)).searchIndexes.dropped,
		).toEqual([]);
		expect(kept.calls).toEqual([]);
		const dropped = fakeDb([textLive, vecLive, extra]);
		const report = await syncCollection(dropped.db, articles, {
			dropUnknownIndexes: true,
		});
		expect(report.searchIndexes.dropped).toEqual(['old']);
		expect(dropped.calls).toEqual([['drop', 'old']]);
	});

	test('a dry run reports and sends nothing', async () => {
		const { db, calls } = fakeDb([]);
		const report = await syncCollection(db, articles, { dryRun: true });
		expect(report.searchIndexes.created).toEqual([
			'articles_text',
			'articles_vec',
		]);
		expect(calls).toEqual([]);
	});

	test('a server without mongot is a reported skip, never a crash', async () => {
		const { db, calls } = fakeDb('unavailable');
		const report = await syncCollection(db, articles);
		expect(report.searchIndexes.unavailable).toBe(true);
		expect(report.searchIndexes.created).toEqual([]);
		expect(calls).toEqual([]);
	});

	test('requireSearch turns that skip into a SearchUnavailableError', async () => {
		const { db } = fakeDb('unavailable');
		const error = await rejection(
			syncCollection(db, articles, { requireSearch: true }),
		);
		expect(error).toBeInstanceOf(SearchUnavailableError);
		expect((error as SearchUnavailableError).code).toBe('SEARCH_UNAVAILABLE');
	});

	test('a collection with no search index never asks the server about them', async () => {
		const plain = defineCollection({
			name: 'search_plain',
			schema: z.object({ _id: id() }),
		});
		const { db } = fakeDb('unavailable');
		const report = await syncCollection(db, plain, { requireSearch: true });
		expect(report.searchIndexes.unavailable).toBe(false);
	});

	test('a write refused for lack of mongot comes back typed', async () => {
		const { db } = fakeDb('missing');
		const refused = Object.assign(new Error('SearchNotEnabled'), {
			code: 31082,
		});
		(
			db.collection('x') as unknown as { createSearchIndexes: () => never }
		).createSearchIndexes = () => {
			throw refused;
		};
		expect(await rejection(syncCollection(db, articles))).toBeInstanceOf(
			SearchUnavailableError,
		);
	});
});
