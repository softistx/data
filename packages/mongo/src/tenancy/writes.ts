import { isRecord, requireFilter } from '../collection/filters';
import { touchedBy } from '../collection/touched-by';
import type {
	FilterOf,
	ManyPatch,
	NewOf,
	Patch,
	UpdateOptions,
} from '../collection/types';
import type { IdOf, ReadDocumentOf } from '../definition/define-collection';
import type { TenantContext } from './context';
import { owned, within } from './reads';

// Throws when a patch writes or removes the tenant field: as a field, under
// any operator, or as either side of a `$rename`. With `_id` immutable too, a
// document never leaves its tenant, so checking the tenant before a write by
// id is enough. The message names the call and the collection, never a value.
function refuseTenantField<Def>(
	ctx: TenantContext<Def>,
	method: string,
	patch: unknown,
): void {
	if (isRecord(patch) && touchedBy(patch).written.has(ctx.field)) {
		throw new TypeError(
			`${method} on "${ctx.name}": "${ctx.field}" is immutable, and a scoped write never changes it. Leave it out; a document never moves to another tenant`,
		);
	}
}

// The caller's own filter, before the tenant makes every filter non-empty.
const nonEmpty = <Def>(
	ctx: TenantContext<Def>,
	method: string,
	filter: unknown,
) => requireFilter(ctx, method, filter);

const stamp = <Def>(ctx: TenantContext<Def>, values: object) =>
	({ ...values, [ctx.field]: ctx.tenantId }) as NewOf<Def>;

export const create = <Def>(ctx: TenantContext<Def>, values: object) =>
	ctx.c.create(stamp(ctx, values));

export const createMany = <Def>(
	ctx: TenantContext<Def>,
	values: readonly object[],
) => ctx.c.createMany(values.map((v) => stamp(ctx, v)));

export async function update<Def>(
	ctx: TenantContext<Def>,
	id: IdOf<Def> | string,
	patch: unknown,
	options?: UpdateOptions,
): Promise<ReadDocumentOf<Def>> {
	refuseTenantField(ctx, 'update', patch);
	await owned(ctx, 'update', id);
	return ctx.c.update(id, patch as Patch<Def>, options);
}

export async function remove<Def>(
	ctx: TenantContext<Def>,
	id: IdOf<Def> | string,
): Promise<ReadDocumentOf<Def>> {
	await owned(ctx, 'delete', id);
	return ctx.c.delete(id);
}

export async function deleteMany<Def>(
	ctx: TenantContext<Def>,
	filter: FilterOf<Def>,
): Promise<number> {
	nonEmpty(ctx, 'deleteMany', filter);
	return ctx.c.deleteMany(within(ctx, filter));
}

export async function hardDeleteMany<Def>(
	ctx: TenantContext<Def>,
	filter: FilterOf<Def>,
): Promise<number> {
	nonEmpty(ctx, 'hardDeleteMany', filter);
	return ctx.c.hardDeleteMany(within(ctx, filter));
}

export async function updateMany<Def>(
	ctx: TenantContext<Def>,
	filter: unknown,
	patch: unknown,
	options?: object,
): Promise<number> {
	nonEmpty(ctx, 'updateMany', filter);
	refuseTenantField(ctx, 'updateMany', patch);
	return ctx.c.updateMany(
		within(ctx, filter as FilterOf<Def>),
		patch as ManyPatch<Def>,
		options as UpdateOptions,
	);
}

/** Looks among the archived too; another tenant's document, or none, is a `NotFoundError`. */
export async function restore<Def>(
	ctx: TenantContext<Def>,
	id: IdOf<Def> | string,
): Promise<ReadDocumentOf<Def>> {
	await owned(ctx, 'restore', id, { withDeleted: true });
	const c = ctx.c as unknown as {
		restore(id: unknown): Promise<ReadDocumentOf<Def>>;
	};
	return c.restore(id);
}
