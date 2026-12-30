// What `scopeToTenant`'s types give and refuse, checked by `tsc` and never run.

import type { Db, ObjectId } from 'mongodb';
import { z } from 'zod';
import {
	defineCollection,
	getCollection,
	id,
	scopeToTenant,
	tenantField,
} from '../../src';
import { users } from '../schema';

declare const db: Db;
declare const tenant: ObjectId;
declare const other: ObjectId;

const notes = defineCollection({
	name: 'notes',
	schema: z.object({ _id: id(), ...tenantField, text: z.string() }),
	softDelete: true,
});
const plain = defineCollection({
	name: 'plain',
	schema: z.object({ _id: id(), text: z.string() }),
});

const mine = scopeToTenant(getCollection(db, notes), tenant);
const field: 'tenantId' = mine.field;
void field;

// A collection without the tenant field cannot be scoped.
// @ts-expect-error `users` is not tenant-owned
scopeToTenant(getCollection(db, users), tenant);
// @ts-expect-error `notes` has no `orgId`
scopeToTenant(getCollection(db, notes), tenant, { field: 'orgId' });

export async function writes() {
	await mine.create({ text: 'x' });
	// @ts-expect-error the scope sets tenantId
	await mine.create({ text: 'x', tenantId: other });
	// @ts-expect-error the scope sets tenantId
	await mine.createMany([{ text: 'x', tenantId: other }]);
	// @ts-expect-error tenantId is immutable
	await mine.update({} as ObjectId, { tenantId: other });
	// @ts-expect-error tenantId is immutable
	await mine.updateMany({ text: 'x' }, { tenantId: other });
	await mine.update({} as ObjectId, { text: 'y' }, { audit: false });
	// @ts-expect-error withDeleted takes the bookkeeping operators only
	await mine.updateMany({ text: 'x' }, { text: 'y' }, { withDeleted: true });
	// An operator is not checked by the types: it is refused at run time only.
	await mine.update({} as ObjectId, { $set: { tenantId: other } });
}

export async function counts() {
	await mine.count({}, { limit: 100 });
	// @ts-expect-error `exists` takes no limit
	await mine.exists({}, { limit: 1 });
	// @ts-expect-error `getById` takes no limit
	await mine.getById('a', { limit: 1 });
}

// `restore` exists with a soft delete only, as on the collection.
void mine.restore;
const hard = scopeToTenant(
	getCollection(
		db,
		defineCollection({
			name: 'hard',
			schema: z.object({ _id: id(), ...tenantField }),
		}),
	),
	tenant,
);
// @ts-expect-error no soft delete, nothing to restore
void hard.restore({} as ObjectId);
void plain;
