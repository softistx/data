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
