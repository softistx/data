import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { rejection } from '../../test/rejection';
import { users } from '../../test/schema';
import { startMongo, type TestServer } from '../../test/server';
import { getCollection } from '../collection/get-collection';
import { defineCollection } from '../definition/define-collection';
import { id, objectId } from '../definition/fields';
import { InvalidCursorError, NotFoundError } from '../errors/data-error';
import { isTenantOwned, tenantField, tenantFieldOf } from './owned';
import { scopeToTenant } from './scoped';

const notes = defineCollection({
	name: 'notes',
	schema: z.object({
		_id: id(),
		...tenantField,
		text: z.string(),
		tags: z.array(z.string()).default([]),
	}),
	indexes: [{ key: { tenantId: 1, text: 1 }, name: 'notes_tenant_text' }],
	timestamps: true,
	softDelete: true,
});

const linked = defineCollection({
	name: 'linked',
	schema: z.object({
		_id: id(),
		label: z.string(),
		owners: z.array(objectId()).default([]),
	}),
	timestamps: true,
	softDelete: true,
});

const memos = defineCollection({
	name: 'memos',
	schema: z.object({ _id: id(), ...tenantFieldOf('orgId'), text: z.string() }),
});

let t: TestServer;
beforeAll(async () => {
	t = await startMongo();
}, 120_000);
beforeEach(() => t.reset());
afterAll(() => t?.stop());

const tenantA = new ObjectId();
const tenantB = new ObjectId();

async function setup() {
	const collection = getCollection(t.db, notes);
	await collection.sync();
	return {
		collection,
		a: scopeToTenant(collection, tenantA),
		b: scopeToTenant(collection, tenantB),
	};
}

describe('scoped', () => {
	test('create stamps the scope tenant, even over a smuggled value', async () => {
		const { a } = await setup();
		expect((await a.create({ text: 'A1' })).tenantId).toEqual(tenantA);
		const smuggled = { text: 'A2', tenantId: tenantB } as never;
		expect((await a.create(smuggled)).tenantId).toEqual(tenantA);
	});

	test('reads see their own tenant only', async () => {
		const { a, b } = await setup();
		await a.create({ text: 'A1' });
		await a.create({ text: 'A2' });
		await b.create({ text: 'B1' });
		expect((await a.findMany()).map((n) => n.text).sort()).toEqual([
			'A1',
			'A2',
		]);
		expect(await b.count()).toBe(1);
		expect(await b.exists({ text: 'A1' })).toBe(false);
		expect(await b.findFirst({ text: 'A1' })).toBeUndefined();
		const page = await b.paginateByCursor({ limit: 10 });
		expect(page.items.map((n) => n.text)).toEqual(['B1']);
	});

	test('a cursor is bound to its tenant', async () => {
		const { a, b } = await setup();
		for (const text of ['A1', 'A2']) await a.create({ text });
		for (const text of ['B1', 'B2']) await b.create({ text });
		const first = await a.paginateByCursor({ limit: 1 });
		const cursor = first.nextCursor ?? undefined;
		expect(cursor).toBeTruthy();
		const next = await a.paginateByCursor({ limit: 1, after: cursor });
		expect(next.items).toHaveLength(1);
		expect(
			await rejection(b.paginateByCursor({ limit: 1, after: cursor })),
		).toBeInstanceOf(InvalidCursorError);
	});

	test('a filter naming another tenant cannot widen the scope', async () => {
		const { a, b } = await setup();
		await a.create({ text: 'A1' });
		expect(await b.findMany({ filter: { tenantId: tenantA } })).toEqual([]);
		expect(await b.count({ tenantId: tenantA })).toBe(0);
	});

	test('another tenant document is not found by id', async () => {
		const { a, b } = await setup();
		const note = await a.create({ text: 'A1' });
		expect(await b.findById(note._id)).toBeUndefined();
		expect(await b.findById(note.id)).toBeUndefined();
		expect(await rejection(b.getById(note._id))).toBeInstanceOf(NotFoundError);
		expect((await a.getById(note.id)).text).toBe('A1');
	});

	test('another tenant cannot update or delete a document', async () => {
		const { a, b } = await setup();
		const note = await a.create({ text: 'A1' });
		expect(await rejection(b.update(note._id, { text: 'x' }))).toBeInstanceOf(
			NotFoundError,
		);
		expect(await rejection(b.delete(note._id))).toBeInstanceOf(NotFoundError);
		expect((await a.getById(note._id)).text).toBe('A1');
	});

	test('update and delete work within the tenant; delete is soft', async () => {
		const { a } = await setup();
		const note = await a.create({ text: 'A1' });
		expect((await a.update(note._id, { text: "A1'" })).text).toBe("A1'");
		await a.delete(note._id);
		expect(await a.findById(note._id)).toBeUndefined();
		expect(
			(await a.findById(note._id, { withDeleted: true }))?.deletedAt,
		).toBeInstanceOf(Date);
	});
});

describe('scoped writes never move a document to another tenant', () => {
	test('the tenant field in a patch is refused, as a field or under an operator', async () => {
		const { a, b } = await setup();
		const note = await a.create({ text: 'A1' });
		const patches = [
			{ text: 'x', tenantId: tenantB },
			{ $set: { tenantId: tenantB } },
			{ $unset: { tenantId: '' } },
			{ $set: { 'tenantId.x': 1 } },
			{ $rename: { text: 'tenantId' } },
			{ $rename: { tenantId: 'text' } },
		];
		for (const patch of patches) {
			expect(
				await rejection(a.update(note._id, patch as never)),
			).toBeInstanceOf(TypeError);
		}
		expect((await a.getById(note._id)).tenantId).toEqual(tenantA);
		expect(await b.findById(note._id)).toBeUndefined();
	});

	test('an operator patch without the field works', async () => {
		const { a } = await setup();
		const note = await a.create({ text: 'A1' });
		expect((await a.update(note._id, { $set: { text: 'A2' } })).text).toBe(
			'A2',
		);
	});

	test('restore brings back an archived document of the tenant only', async () => {
		const { a, b } = await setup();
		const note = await a.create({ text: 'A1' });
		await a.delete(note._id);
		expect(await rejection(b.restore(note._id))).toBeInstanceOf(NotFoundError);
		expect(await a.findById(note._id)).toBeUndefined();
		const restored = await a.restore(note._id);
		expect(restored.deletedAt).toBeNull();
		expect((await a.findById(note._id))?.text).toBe('A1');
	});

	test('updateMany patches within the tenant, archived ones on request', async () => {
		const { a, b } = await setup();
		const live = await a.create({ text: 'same' });
		const archived = await a.create({ text: 'same' });
		await a.delete(archived._id);
		await b.create({ text: 'same' });
		expect(await a.updateMany({ text: 'same' }, { text: 'x' })).toBe(1);
		expect((await a.getById(live._id)).text).toBe('x');
		const onArchived = { _id: archived._id };
		const withDeleted = { withDeleted: true };
		const before = await a.findById(archived._id, withDeleted);
		expect(
			await a.updateMany(onArchived, { $addToSet: { tags: 't' } }, withDeleted),
		).toBe(1);
		const tagged = await a.findById(archived._id, withDeleted);
		expect(tagged?.tags).toEqual(['t']);
		expect(tagged?.updatedAt).toEqual(before?.updatedAt);
		expect(
			await a.updateMany(onArchived, { $pull: { tags: 't' } }, withDeleted),
		).toBe(1);
		expect((await a.findById(archived._id, withDeleted))?.tags).toEqual([]);
		expect(await b.count({ text: 'same' })).toBe(1);
		expect(
			await rejection(
				a.updateMany({ text: 'x' }, { $set: { tenantId: tenantB } } as never),
			),
		).toBeInstanceOf(TypeError);
	});

	test('updateMany withDeleted takes $addToSet and $pull only', async () => {
		const { a } = await setup();
		const note = await a.create({ text: 'A1' });
		for (const patch of [{ $set: { text: 'y' } }, { text: 'y' }, {}]) {
			expect(
				await rejection(
					a.updateMany({ _id: note._id }, patch as never, {
						withDeleted: true,
					}),
				),
			).toBeInstanceOf(TypeError);
		}
		expect((await a.getById(note._id)).text).toBe('A1');
	});

	test('deleteMany deletes within the tenant only', async () => {
		const { a, b } = await setup();
		await a.create({ text: 'same' });
		await b.create({ text: 'same' });
		expect(await a.deleteMany({ text: 'same' })).toBe(1);
		expect(await b.count({ text: 'same' })).toBe(1);
	});

	test('createMany stamps the scope tenant on each document', async () => {
		const { a, b } = await setup();
		const made = await a.createMany([{ text: 'one' }, { text: 'two' }]);
		expect(made.map((n) => n.tenantId)).toEqual([tenantA, tenantA]);
		expect(await a.count()).toBe(2);
		expect(await b.count()).toBe(0);
		expect(await a.createMany([])).toEqual([]);
	});

	test('hardDeleteMany removes for good, archived ones included, within the tenant only', async () => {
		const { a, b } = await setup();
		const live = await a.create({ text: 'gone' });
		const archived = await a.create({ text: 'gone' });
		await a.delete(archived._id);
		await b.create({ text: 'gone' });
		expect(await a.hardDeleteMany({ text: 'gone' })).toBe(2);
		expect(await a.findById(live._id, { withDeleted: true })).toBeUndefined();
		expect(
			await a.findById(archived._id, { withDeleted: true }),
		).toBeUndefined();
		expect(await b.count({ text: 'gone' })).toBe(1);
	});
});

describe('a configurable field', () => {
	test('filters, stamps and refuses on the named field', async () => {
		const collection = getCollection(t.db, memos);
		await collection.sync();
		const a = scopeToTenant(collection, tenantA, { field: 'orgId' });
		const b = scopeToTenant(collection, tenantB, { field: 'orgId' });
		const memo = await a.create({ text: 'm' });
		expect(memo.orgId).toEqual(tenantA);
		expect(await b.findMany({ filter: { orgId: tenantA } })).toEqual([]);
		expect(await rejection(b.update(memo._id, { text: 'x' }))).toBeInstanceOf(
			NotFoundError,
		);
		expect(
			await rejection(
				a.update(memo._id, { $set: { orgId: tenantB } } as never),
			),
		).toBeInstanceOf(TypeError);
		const noteCollection = getCollection(t.db, notes);
		const bad = () =>
			// @ts-expect-error `notes` has no orgId
			scopeToTenant(noteCollection, tenantA, { field: 'orgId' });
		expect(bad).toBeFunction();
	});
});

describe('guards', () => {
	test('isTenantOwned reads the schema shape', () => {
		expect(isTenantOwned(notes)).toBe(true);
		expect(isTenantOwned(users)).toBe(false);
		expect(isTenantOwned(memos)).toBe(false);
		expect(isTenantOwned(memos, 'orgId')).toBe(true);
	});
});

describe('refusals and messages', () => {
	test('an empty filter is refused before the tenant is added, and nothing changes', async () => {
		const { a } = await setup();
		await a.create({ text: 'keep' });
		const calls = {
			deleteMany: () => a.deleteMany({}),
			hardDeleteMany: () => a.hardDeleteMany({}),
			updateMany: () => a.updateMany({}, { text: 'x' }),
			updateManyWithDeleted: () =>
				a.updateMany({}, { $addToSet: { tags: 't' } }, { withDeleted: true }),
		};
		for (const call of Object.values(calls)) {
			const error = await rejection(call());
			expect(error).toBeInstanceOf(TypeError);
			expect((error as Error).message).toContain('needs a filter');
			expect((error as Error).message).toContain('"notes"');
		}
		const [only] = await a.findMany();
		expect(only?.text).toBe('keep');
		expect(only?.tags).toEqual([]);
	});

	test('messages name the call and the collection', async () => {
		const { a, b } = await setup();
		const note = await a.create({ text: 'A1' });
		const missing = await rejection(b.getById(note._id));
		expect((missing as Error).message).toBe(
			`getById on "notes": no document ${String(note._id)} in this tenant`,
		);
		const immutable = await rejection(
			a.update(note._id, { $set: { tenantId: tenantB } } as never),
		);
		expect((immutable as Error).message).toStartWith(
			'update on "notes": "tenantId" is immutable',
		);
		const many = await rejection(
			a.updateMany({ text: 'A1' }, { $rename: { text: 'tenantId' } } as never),
		);
		expect((many as Error).message).toStartWith(
			'updateMany on "notes": "tenantId" is immutable',
		);
	});

	test('update forwards its options: a silent update leaves updatedAt alone', async () => {
		const { a } = await setup();
		const note = await a.create({ text: 'A1' });
		const silent = await a.update(note._id, { text: 'x' }, { audit: false });
		expect(silent.updatedAt).toEqual(note.updatedAt);
	});
});

describe('updateMany withDeleted on the collection', () => {
	test('string ids are coerced; other operators and an empty filter are refused', async () => {
		const owner = new ObjectId();
		const collection = getCollection(t.db, linked);
		await collection.sync();
		const row = await collection.create({ label: 'l' });
		await collection.delete(row._id);
		const before = await collection.findById(row._id, { withDeleted: true });
		const n = await collection.updateMany(
			{ _id: row.id },
			{ $addToSet: { owners: owner.toHexString() } } as never,
			{ withDeleted: true },
		);
		expect(n).toBe(1);
		const found = await collection.findById(row._id, { withDeleted: true });
		expect(found?.owners).toEqual([owner]);
		expect(found?.updatedAt).toEqual(before?.updatedAt);
		for (const patch of [{ $set: { label: 'x' } }, { label: 'x' }, {}]) {
			expect(
				await rejection(
					collection.updateMany({ _id: row._id }, patch as never, {
						withDeleted: true,
					}),
				),
			).toBeInstanceOf(TypeError);
		}
		expect(
			await rejection(
				collection.updateMany(
					{},
					{ $pull: { owners: owner } },
					{ withDeleted: true },
				),
			),
		).toBeInstanceOf(TypeError);
		expect(
			await rejection(
				collection.updateMany(
					{ _id: row._id },
					{ $set: { _id: new ObjectId() } } as never,
					{
						withDeleted: true,
					},
				),
			),
		).toBeInstanceOf(TypeError);
	});
});
