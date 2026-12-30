import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { rejection } from '../../test/rejection';
import { startMongo, type TestServer } from '../../test/server';
import { defineCollection } from '../definition/define-collection';
import { id } from '../definition/fields';
import { tenantField } from '../tenancy/owned';
import { scopeToTenant } from '../tenancy/scoped';
import { getCollection } from './get-collection';

const tasks = defineCollection({
	name: 'tasks',
	schema: z.object({ _id: id(), ...tenantField, text: z.string() }),
	softDelete: true,
});

let t: TestServer;
beforeAll(async () => {
	t = await startMongo();
}, 120_000);
beforeEach(() => t.reset());
afterAll(() => t?.stop());

const mine = new ObjectId();
const theirs = new ObjectId();

/** Three live tasks and an archived one in `mine`, one live in `theirs`. */
async function setup() {
	const collection = getCollection(t.db, tasks);
	const a = scopeToTenant(collection, mine);
	const made = await a.createMany(
		['a', 'b', 'c', 'd'].map((text) => ({ text })),
	);
	await a.delete(made[3]?._id as ObjectId);
	await scopeToTenant(collection, theirs).create({ text: 'e' });
	return { collection, a };
}

test('count stops at limit', async () => {
	const { collection } = await setup();
	expect(await collection.count({}, { limit: 2 })).toBe(2);
	expect(await collection.count({}, { limit: 100 })).toBe(4);
	expect(await collection.count()).toBe(4);
	expect(await collection.count({}, { limit: undefined })).toBe(4);
	expect(await collection.count({}, { limit: 5, withDeleted: true })).toBe(5);
});

test('a scoped count stops at limit, inside its tenant', async () => {
	const { a } = await setup();
	expect(await a.count({}, { limit: 2 })).toBe(2);
	expect(await a.count({}, { limit: 100 })).toBe(3);
	expect(await a.count({}, { limit: 100, withDeleted: true })).toBe(4);
});

test('a limit that is not a whole number of at least 1 is a RangeError', async () => {
	const { collection, a } = await setup();
	for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
		const error = await rejection(collection.count({}, { limit }));
		expect(error).toBeInstanceOf(RangeError);
		expect((error as RangeError).message).toBe(
			`count on "tasks": limit must be an integer of at least 1, not ${limit}`,
		);
		expect(await rejection(a.count({}, { limit }))).toBeInstanceOf(RangeError);
	}
});
