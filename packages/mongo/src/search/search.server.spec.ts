import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startMongo, type TestServer } from '../../test/server';
import { searchFilter } from './index';

// The patterns run in MongoDB's PCRE2, not in JavaScript's engine.
let server: TestServer;

beforeAll(async () => {
	server = await startMongo();
	const stored = 'Résumé Ælfric Straße がき';
	await server.db.collection('files').insertMany([
		{ name: stored.normalize('NFC'), form: 'NFC' },
		{ name: stored.normalize('NFD'), form: 'NFD' },
	]);
}, 120_000);
afterAll(async () => {
	await server?.stop();
});

describe('raw mode on a server', () => {
	test.each(['resume', 'RÉSUMÉ', 'aelfric', 'strasse esu'])(
		'%j finds both compositions',
		async (typed) => {
			const found = await server.db
				.collection('files')
				.find(searchFilter(typed, { field: 'name', mode: 'raw' }))
				.toArray();
			expect(found.map((d) => d['form']).sort()).toEqual(['NFC', 'NFD']);
		},
	);
});

describe('raw mode on stacked and base-letter accents', () => {
	beforeAll(async () => {
		const stored = 'Nguyễn Đức Søren Łódź';
		await server.db.collection('people').insertMany([
			{ name: stored.normalize('NFC'), form: 'NFC' },
			{ name: stored.normalize('NFD'), form: 'NFD' },
			{ name: stored.toUpperCase(), form: 'upper' },
		]);
	});

	test.each(['nguyen duc', 'soren', 'lodz', 'Đức'])(
		'%j finds every stored form',
		async (typed) => {
			const found = await server.db
				.collection('people')
				.find(searchFilter(typed, { field: 'name', mode: 'raw' }))
				.toArray();
			expect(found.map((d) => d['form']).sort()).toEqual([
				'NFC',
				'NFD',
				'upper',
			]);
		},
	);
});

describe('raw mode on letters Unicode composes', () => {
	const stored = 'Йод русский ガイド 한글 हिन्दी Ǯ ﬁn 𞤀𞤣 𖵨';

	beforeAll(async () => {
		await server.db.collection('scripts').insertMany([
			{ name: stored.normalize('NFC'), form: 'NFC' },
			{ name: stored.normalize('NFD'), form: 'NFD' },
		]);
	});

	test.each([
		'Йод',
		'РУССКИЙ',
		'иод',
		'ガイド',
		'한글',
		'하',
		'हिन्दी',
		'ʒ',
		'ﬁn',
		'𞤀𞤣',
		'𞤢',
		'𖵨',
	])('%j finds both compositions', async (typed) => {
		const found = await server.db
			.collection('scripts')
			.find(searchFilter(typed, { field: 'name', mode: 'raw' }))
			.toArray();
		expect(found.map((d) => d['form']).sort()).toEqual(['NFC', 'NFD']);
	});

	test.each(['a', 'o', 'oe', 'й', 'α', '한', 'क़', 'ệ', '𞤢'])(
		'the server accepts a long word of %j',
		async (char) => {
			const found = await server.db
				.collection('scripts')
				.find(searchFilter(char.repeat(5_000), { field: 'name', mode: 'raw' }))
				.toArray();
			expect(found).toEqual([]);
		},
	);
});
