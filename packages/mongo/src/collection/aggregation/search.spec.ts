import { describe, expect, test } from 'bun:test';
import type { Collection, Document } from 'mongodb';
import { z } from 'zod';
import { rejection } from '../../../test/rejection';
import { defineCollection } from '../../definition/define-collection';
import { id } from '../../definition/fields';
import { SearchUnavailableError } from '../../errors/search-unavailable-error';
import { WriteStageError } from '../../errors/write-stage-error';
import { createContext } from '../context';
import { aggregateRead } from './aggregate-read';
import { scoreMeta, withScore } from './search';

const notes = defineCollection({
	name: 'search_notes',
	schema: z.object({ _id: id(), text: z.string() }),
	softDelete: true,
});
const plain = defineCollection({
	name: 'search_plain_notes',
	schema: z.object({ _id: id(), text: z.string() }),
});

/** A context whose driver collection records the pipeline it is sent. */
function recording(definition: typeof notes | typeof plain, fail?: unknown) {
	const sent: Document[][] = [];
	const collection = {
		aggregate: (stages: Document[]) => {
			sent.push(stages);
			return {
				toArray: async () => {
					if (fail) throw fail;
					return [];
				},
			};
		},
	} as unknown as Collection;
	const db = { collection: () => collection } as never;
	const ctx = createContext(db, definition, {} as never);
	return { ctx, sent };
}

const search = { $search: { index: 'i', text: { query: 'q', path: 'text' } } };
const vector = {
	$vectorSearch: {
		index: 'v',
		path: 'text',
		query: 'q',
		numCandidates: 50,
		limit: 5,
	},
};
const fusion = {
	$scoreFusion: {
		input: {
			pipelines: { a: [search], b: [vector] },
			normalization: 'sigmoid',
		},
	},
};

describe('aggregateRead with search stages', () => {
	test('puts the soft-delete $match right after the search stage', async () => {
		for (const stage of [search, vector, fusion]) {
			const { ctx, sent } = recording(notes);
			await aggregateRead(ctx, [stage, { $limit: 3 }]);
			expect(sent[0]).toEqual([
				stage,
				{ $match: { deletedAt: null } },
				{ $limit: 3 },
			]);
		}
	});

	test('keeps the $match first for any other pipeline, and leaves search alone without soft delete', async () => {
		const first = recording(notes);
		await aggregateRead(first.ctx, [{ $limit: 1 }]);
		expect(first.sent[0]).toEqual([
			{ $match: { deletedAt: null } },
			{ $limit: 1 },
		]);
		const none = recording(plain);
		await aggregateRead(none.ctx, [search]);
		expect(none.sent[0]).toEqual([search]);
		const all = recording(notes);
		await aggregateRead(all.ctx, [vector], { withDeleted: true });
		expect(all.sent[0]).toEqual([vector]);
	});

	test('still refuses $out and $merge, inside the fusion branches too', async () => {
		const { ctx, sent } = recording(notes);
		for (const bad of [
			[search, { $out: 'x' }],
			[search, { $merge: { into: 'x' } }],
			[
				{
					$scoreFusion: {
						input: { pipelines: { a: [search, { $out: 'x' }] } },
					},
				},
			],
			[{ $rankFusion: { input: { pipelines: { a: [{ $merge: 'x' }] } } } }],
		]) {
			expect(await rejection(aggregateRead(ctx, bad))).toBeInstanceOf(
				WriteStageError,
			);
		}
		expect(sent).toEqual([]);
	});

	test('a server without mongot answers a SearchUnavailableError', async () => {
		const { ctx } = recording(
			notes,
			Object.assign(new Error('SearchNotEnabled'), { code: 31082 }),
		);
		expect(await rejection(aggregateRead(ctx, [search]))).toBeInstanceOf(
			SearchUnavailableError,
		);
	});
});

describe('score helpers', () => {
	test('build the $meta stages', () => {
		expect(withScore('vectorSearchScore')).toEqual({
			$addFields: { score: { $meta: 'vectorSearchScore' } },
		});
		expect(withScore('searchScore', 'relevance')).toEqual({
			$addFields: { relevance: { $meta: 'searchScore' } },
		});
		expect(scoreMeta('searchScoreDetails')).toEqual({
			$meta: 'searchScoreDetails',
		});
	});
});
