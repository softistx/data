import { describe, expect, test } from 'bun:test';
import type { IndexDescription, IndexDescriptionInfo } from 'mongodb';
import { indexMatches, normalizeIndex } from './index-diff';

/** As `listIndexes` reads an index back. */
const live = (index: Record<string, unknown>) =>
	({ v: 2, name: 'i', ...index }) as unknown as IndexDescriptionInfo;

const wanted = (index: Record<string, unknown>) =>
	({ name: 'i', ...index }) as unknown as IndexDescription;

/** A text index on `title` and `body`, between a prefix and a suffix key. */
const liveText = live({
	key: { z: 1, y: -1, _fts: 'text', _ftsx: 1, d: 1 },
	weights: { body: 1, title: 1 },
	default_language: 'english',
	language_override: 'language',
	textIndexVersion: 3,
});
const textKey = { z: 1, y: -1, title: 'text', body: 'text', d: 1 };

describe('a text index', () => {
	test('matches what the server reads back', () => {
		expect(indexMatches(wanted({ key: textKey }), liveText)).toBe(true);
		expect(normalizeIndex(liveText).key).toEqual(
			normalizeIndex(wanted({ key: textKey })).key,
		);
	});

	test('matches with everything spelled out, in any order of its fields', () => {
		const index = wanted({
			key: { z: 1, y: -1, body: 'text', title: 'text', d: 1 },
			weights: { title: 1 },
			default_language: 'english',
			language_override: 'language',
			textIndexVersion: 3,
		});
		expect(indexMatches(index, liveText)).toBe(true);
	});

	test('a field given only a weight is one of its fields', () => {
		const index = wanted({ key: { title: 'text' }, weights: { body: 5 } });
		const read = live({
			key: { _fts: 'text', _ftsx: 1 },
			weights: { body: 5, title: 1 },
			default_language: 'english',
			language_override: 'language',
			textIndexVersion: 3,
		});
		expect(indexMatches(index, read)).toBe(true);
	});

	test.each([
		[
			'a field added',
			{ key: { z: 1, y: -1, title: 'text', body: 'text', tags: 'text', d: 1 } },
		],
		['a field removed', { key: { z: 1, y: -1, title: 'text', d: 1 } }],
		['another weight', { key: textKey, weights: { title: 5 } }],
		['another default language', { key: textKey, default_language: 'none' }],
		['another override field', { key: textKey, language_override: 'idioma' }],
		['another version asked for', { key: textKey, textIndexVersion: 2 }],
		['a prefix removed', { key: { z: 1, title: 'text', body: 'text', d: 1 } }],
		[
			'another prefix order',
			{ key: { y: -1, z: 1, title: 'text', body: 'text', d: 1 } },
		],
		[
			'another suffix direction',
			{ key: { z: 1, y: -1, title: 'text', body: 'text', d: -1 } },
		],
		[
			'a suffix made a prefix',
			{ key: { z: 1, y: -1, d: 1, title: 'text', body: 'text' } },
		],
		// MongoDB refuses it (error 67): a change, so that sync says so.
		[
			'its fields pulled apart',
			{ key: { z: 1, y: -1, title: 'text', d: 1, body: 'text' } },
		],
	])('%s is another index', (_change, index) => {
		expect(indexMatches(wanted(index), liveText)).toBe(false);
	});
});

describe('the versions the server adds', () => {
	const geo = live({ key: { at: '2dsphere' }, '2dsphereIndexVersion': 4 });

	test('are not a change when the definition asks for none', () => {
		expect(indexMatches(wanted({ key: { at: '2dsphere' } }), geo)).toBe(true);
	});

	test('are compared when the definition asks for one', () => {
		const asked = (version: number) =>
			wanted({ key: { at: '2dsphere' }, '2dsphereIndexVersion': version });
		expect(indexMatches(asked(4), geo)).toBe(true);
		expect(indexMatches(asked(3), geo)).toBe(false);
	});
});
