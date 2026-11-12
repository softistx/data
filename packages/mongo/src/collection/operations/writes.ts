import type { Document } from 'mongodb';
import { OptimisticLockError } from '../../errors/data-error';
import { coerceFields, coerceId } from '../coerce';
import { type CollectionContext, notFound, run } from '../context';
import { toDocument, toUpdate, withId } from '../documents';
import {
	coerced,
	type Fields,
	isRecord,
	live,
	mergeFilters,
	requireFilter,
	scoped,
} from '../filters';
import { refuseFixed, refuseId } from '../stamp-writes';
import { findOne } from './reads';

/** The version a document is at, whatever the field is called. */
function versionOf(
	ctx: CollectionContext,
	document: Fields,
): number | undefined {
	const field = ctx.stamps.version;
	if (!field) return undefined;
	const value = document[field];
	return typeof value === 'number' ? value : undefined;
}

/**
 * `findOneAndUpdate` answers `null` for a document that is not there, one
 * that is soft-deleted, and one whose version moved. Only a second read
 * tells them apart.
 */
async function updatedOrThrow(
	ctx: CollectionContext,
	id: unknown,
	filter: Fields,
	update: Fields,
	expectedVersion: number | undefined,
): Promise<Fields> {
	const updated = await run(ctx, async () =>
		ctx.collection.findOneAndUpdate(filter, update, {
			...ctx.sessionOption,
			returnDocument: 'after',
		}),
	);
	if (updated) return withId(ctx, updated as Fields);

	if (expectedVersion !== undefined) {
		const current = await findOne(ctx, { _id: id });
		if (current) {
			const actualVersion = versionOf(ctx, current);
			throw new OptimisticLockError(
				`Document ${String(id)} of "${ctx.name}" is at version ${String(
					actualVersion,
				)}, not ${expectedVersion}: it changed since it was read`,
				{
					collection: ctx.name,
					id,
					expectedVersion,
					actualVersion,
				},
			);
		}
	}
	throw notFound(ctx, id);
}

/** What a soft delete writes: the stamps, and the lock if there is one. */
function softDeleteUpdate(ctx: CollectionContext): Fields {
	const { deletedAt, deletedBy, version } = ctx.stamps;
	const set: Fields = {};
	if (deletedAt) set[deletedAt] = new Date();
	if (ctx.actor !== undefined && deletedBy) set[deletedBy] = ctx.actor;
	const update: Fields = { $set: set };
	if (ctx.locks && version) update['$inc'] = { [version]: 1 };
	return update;
}

export async function create(
	ctx: CollectionContext,
	values: unknown,
): Promise<Fields> {
	const document = toDocument(ctx, values);
	return run(ctx, async () => {
		await ctx.collection.insertOne(document as Document, {
			...ctx.sessionOption,
		});
		return withId(ctx, document);
	});
}

export async function createMany(
	ctx: CollectionContext,
	values: readonly unknown[],
): Promise<Fields[]> {
	if (values.length === 0) return [];
	const documents = values.map((value) => toDocument(ctx, value));
	return run(ctx, async () => {
		await ctx.collection.insertMany(documents as Document[], {
			...ctx.sessionOption,
		});
		return documents.map((document) => withId(ctx, document));
	});
}

export async function update(
	ctx: CollectionContext,
	id: unknown,
	patch: unknown,
	audit = true,
): Promise<Fields> {
	id = coerceId(ctx, id);
	const versionField = ctx.stamps.version;
	const { update: patched, expectedVersion } = toUpdate(
		ctx,
		patch,
		'update',
		audit,
	);
	const filter = mergeFilters(
		{
			_id: id,
			...(expectedVersion === undefined || !versionField
				? {}
				: { [versionField]: expectedVersion }),
		},
		live(ctx),
	);
	return updatedOrThrow(ctx, id, filter, patched, expectedVersion);
}

export async function updateMany(
	ctx: CollectionContext,
	filter: unknown,
	patch: unknown,
	audit = true,
	withDeleted = false,
): Promise<number> {
	requireFilter(ctx, 'updateMany', filter);
	if (withDeleted) return bookkeep(ctx, filter, patch);
	const { update: patched } = toUpdate(ctx, patch, 'updateMany', audit);
	return run(ctx, async () => {
		const result = await ctx.collection.updateMany(
			scoped(ctx, filter),
			patched,
			{ ...ctx.sessionOption },
		);
		return result.modifiedCount;
	});
}

/**
 * `updateMany` with `withDeleted`: bookkeeping on documents a soft delete
 * archived, such as who carried a link. It takes `$addToSet` and `$pull`
 * only, so a stale write cannot overwrite what an archive carried, and it
 * stamps nothing: no `updatedAt`, no `updatedBy`, no version raised.
 */
async function bookkeep(
	ctx: CollectionContext,
	filter: unknown,
	patch: unknown,
): Promise<number> {
	if (!isRecord(patch)) {
		throw new TypeError(
			`updateMany: expected MongoDB's operators, not ${String(patch)}`,
		);
	}
	refuseId(ctx, 'updateMany', patch);
	const operators = Object.keys(patch);
	if (
		operators.length === 0 ||
		operators.some((op) => op !== '$addToSet' && op !== '$pull')
	) {
		throw new TypeError(
			`updateMany on "${ctx.name}" with withDeleted takes $addToSet and $pull only`,
		);
	}
	refuseFixed(ctx, 'updateMany', patch);
	const update = ctx.coerces ? coerceFields(ctx.kinds, patch) : { ...patch };
	return run(ctx, async () => {
		const result = await ctx.collection.updateMany(
			coerced(ctx, filter),
			update,
			{ ...ctx.sessionOption },
		);
		return result.modifiedCount;
	});
}

export async function hardDelete(
	ctx: CollectionContext,
	id: unknown,
): Promise<Fields> {
	id = coerceId(ctx, id);
	const deleted = await run(ctx, async () =>
		ctx.collection.findOneAndDelete({ _id: id }, { ...ctx.sessionOption }),
	);
	if (!deleted) throw notFound(ctx, id);
	return withId(ctx, deleted as Fields);
}

export async function hardDeleteMany(
	ctx: CollectionContext,
	filter: unknown,
): Promise<number> {
	requireFilter(ctx, 'hardDeleteMany', filter);
	return run(ctx, async () => {
		const result = await ctx.collection.deleteMany(coerced(ctx, filter), {
			...ctx.sessionOption,
		});
		return result.deletedCount;
	});
}

export async function deleteOne(
	ctx: CollectionContext,
	id: unknown,
): Promise<Fields> {
	id = coerceId(ctx, id);
	if (!ctx.softDeletes) return hardDelete(ctx, id);
	return updatedOrThrow(
		ctx,
		id,
		mergeFilters({ _id: id }, live(ctx)),
		softDeleteUpdate(ctx),
		undefined,
	);
}

export async function deleteMany(
	ctx: CollectionContext,
	filter: unknown,
): Promise<number> {
	requireFilter(ctx, 'deleteMany', filter);
	if (!ctx.softDeletes) return hardDeleteMany(ctx, filter);
	return run(ctx, async () => {
		const result = await ctx.collection.updateMany(
			scoped(ctx, filter),
			softDeleteUpdate(ctx),
			{ ...ctx.sessionOption },
		);
		return result.modifiedCount;
	});
}

export async function restore(
	ctx: CollectionContext,
	id: unknown,
): Promise<Fields> {
	id = coerceId(ctx, id);
	const { deletedAt, deletedBy, updatedAt, version } = ctx.stamps;
	if (!deletedAt) {
		throw new TypeError(`restore: "${ctx.name}" has no soft delete`);
	}
	const set: Fields = { [deletedAt]: null };
	if (deletedBy) set[deletedBy] = null;
	if (ctx.touches && updatedAt) set[updatedAt] = new Date();
	const update: Fields = { $set: set };
	if (ctx.locks && version) update['$inc'] = { [version]: 1 };
	return updatedOrThrow(ctx, id, { _id: id }, update, undefined);
}
