import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	expect,
	test,
} from 'bun:test';
import { BSON, type Db } from 'mongodb';
import { type Harness, harness } from '../test/fixtures';
import { startMongo, type TestServer } from '../test/mongo';
import { mongoSource } from './source/mongo-source';
import { mongoTarget } from './target/mongo-target';

let server: TestServer;
let h: Harness;

beforeAll(async () => {
	server = await startMongo();
}, 120_000);
afterAll(() => server?.stop());
beforeEach(async () => {
	await server.reset();
	await server.client.db('restored').dropDatabase();
	h = await harness();
});
afterEach(() => h.remove());

const EXACT = { promoteValues: false, bsonRegExp: true } as const;

/** What the server holds of the definitions, number types included. */
async function definitions(db: Db): Promise<string> {
	const collections = await db
		.listCollections({}, { nameOnly: false, ...EXACT })
		.toArray();
	const found: Record<string, unknown> = {};
	for (const info of collections.sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const { options } = info as { options?: unknown };
		const indexes =
			info.type === 'view'
				? []
				: await db.collection(info.name).listIndexes(EXACT).toArray();
		found[info.name] = {
			options,
			indexes: indexes
				.map(({ v: _v, ns: _ns, ...index }) => index)
				.sort((a, b) => (a['name'] < b['name'] ? -1 : 1)),
		};
	}
	return BSON.EJSON.stringify(found, { relaxed: false });
}

test('view, validator and index definitions keep int64 and double', async () => {
	const { db } = server;
	await db.createCollection('people', {
		validator: {
			a: { $lt: new BSON.Long(5) },
			b: { $lt: new BSON.Double(5) },
		},
	});
	await db.collection('people').createIndex(
		{ name: 1 },
		{
			name: 'some',
			partialFilterExpression: {
				a: { $gt: new BSON.Long(1) },
				b: { $gt: new BSON.Double(1) },
			},
		},
	);
	await db.createCollection('small', {
		viewOn: 'people',
		pipeline: [{ $addFields: { l: new BSON.Long(1), d: new BSON.Double(2) } }],
	});
	const before = await definitions(db);
	expect(before).toContain('$numberLong');
	expect(before).toContain('$numberDouble');

	const { id } = await h.backups.create(mongoSource({ db }));
	const restored = server.client.db('restored');
	await h.backups.restore(id, mongoTarget({ db: restored }), {
		identities: [h.identity],
	});

	expect(await definitions(restored)).toBe(before);
});
