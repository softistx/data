import type { ObjectId } from 'mongodb';
import type {
	BookkeepingPatch,
	CountOptions,
	CursorPaginateOptions,
	FilterOf,
	FindFirstOptions,
	FindManyOptions,
	IfStamp,
	ManyPatch,
	NewOf,
	Patch,
	ReadOptions,
	TypedCollection,
	UpdateOptions,
} from '../collection/types';
import type { IdOf, ReadDocumentOf } from '../definition/define-collection';
import type { CursorPage } from '../pagination/page';
import type { TenantContext } from './context';
import { DEFAULT_TENANT_FIELD } from './owned';
import * as reads from './reads';
import * as writes from './writes';

/** A definition whose documents carry `Field` as an ObjectId. */
export type TenantOwned<
	Def,
	Field extends string = typeof DEFAULT_TENANT_FIELD,
> = ReadDocumentOf<Def> extends { [P in Field]: ObjectId } ? Def : never;

// The omit distributes over `Patch`'s union, so the operator form (`$set`,
// `$inc`...) stays; a tenant field inside an operator, or in an object the
// types did not check, is refused at run time only.
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
	? Omit<T, K>
	: never;
type ScopedNew<Def, F extends string> = Omit<NewOf<Def>, F>;
type ScopedPatch<Def, F extends string> = DistributiveOmit<Patch<Def>, F>;
type ScopedManyPatch<Def, F extends string> = DistributiveOmit<
	ManyPatch<Def>,
	F
>;

export type ScopedOptions<Field extends string = string> = {
	/** The tenant field of the schema. Default: `tenantId`. */
	field?: Field;
};

/**
 * One collection, seen from one tenant: every read is filtered on its tenant
 * field, every create stamps it, and a document of another tenant is not found,
 * by id included. A service reads and writes through this, never through the
 * collection itself, so no query builds its own tenant filter.
 */
export interface Scoped<Def, Field extends string = 'tenantId'> {
	readonly tenantId: ObjectId;
	/** The field this scope filters and stamps. */
	readonly field: Field;
	findById(
		id: IdOf<Def> | string,
		options?: ReadOptions,
	): Promise<ReadDocumentOf<Def> | undefined>;
	getById(
		id: IdOf<Def> | string,
		options?: ReadOptions,
	): Promise<ReadDocumentOf<Def>>;
	findFirst(
		filter?: FilterOf<Def>,
		options?: FindFirstOptions<Def>,
	): Promise<ReadDocumentOf<Def> | undefined>;
	findMany(options?: FindManyOptions<Def>): Promise<ReadDocumentOf<Def>[]>;
	count(filter?: FilterOf<Def>, options?: CountOptions): Promise<number>;
	exists(filter: FilterOf<Def>, options?: ReadOptions): Promise<boolean>;
	/** The cursor is bound to the tenant: another tenant's is an `InvalidCursorError`. */
	paginateByCursor(
		options?: CursorPaginateOptions<Def>,
	): Promise<CursorPage<ReadDocumentOf<Def>>>;
	create(values: ScopedNew<Def, Field>): Promise<ReadDocumentOf<Def>>;
	/** The same in one insert, each stamped with the scope's tenant; `[]` sends nothing. */
	createMany(
		values: readonly ScopedNew<Def, Field>[],
	): Promise<ReadDocumentOf<Def>[]>;
	/** Checks the document is the tenant's, then writes on its `_id`: two round trips. */
	update(
		id: IdOf<Def> | string,
		patch: ScopedPatch<Def, Field>,
		options?: UpdateOptions,
	): Promise<ReadDocumentOf<Def>>;
	/** Checks the document is the tenant's, then deletes on its `_id`: two round trips. */
	delete(id: IdOf<Def> | string): Promise<ReadDocumentOf<Def>>;
	/** An empty filter is a `TypeError`, as on the collection. */
	deleteMany(filter: FilterOf<Def>): Promise<number>;
	/**
	 * A real delete of every document of this tenant the filter matches,
	 * archived ones included, on a collection with a soft delete. Returns how
	 * many. An empty filter is a `TypeError`.
	 */
	hardDeleteMany(filter: FilterOf<Def>): Promise<number>;
	/**
	 * Patches every document of this tenant the filter matches, and returns how
	 * many changed. An empty filter is a `TypeError`.
	 */
	updateMany(
		filter: FilterOf<Def>,
		patch: ScopedManyPatch<Def, Field>,
		options?: UpdateOptions & { withDeleted?: false | undefined },
	): Promise<number>;
	/**
	 * `{ withDeleted: true }` is the collection's bookkeeping on archived
	 * documents of this tenant too: `$addToSet` and `$pull` only, no stamp.
	 */
	updateMany(
		filter: FilterOf<Def>,
		patch: BookkeepingPatch<Def>,
		options: UpdateOptions & { withDeleted: true },
	): Promise<number>;
	/** Restores a soft-deleted document of this tenant; another tenant's, or none, is a `NotFoundError`. */
	restore: IfStamp<
		Def,
		'deletedAt',
		(id: IdOf<Def> | string) => Promise<ReadDocumentOf<Def>>,
		never
	>;
}

/**
 * Binds a collection to one tenant. Every filter gets the tenant field set to
 * `tenantId` (overriding any caller value), `create`/`createMany` stamp it
 * after the spread, a write by id checks ownership first, a patch touching the
 * field is refused, and cursors are bound to the tenant.
 */
export function scopeToTenant<
	Def,
	const Field extends string = typeof DEFAULT_TENANT_FIELD,
>(
	collection: TypedCollection<TenantOwned<Def, Field>>,
	tenantId: ObjectId,
	options: ScopedOptions<Field> = {},
): Scoped<Def, Field> {
	const field = (options.field ?? DEFAULT_TENANT_FIELD) as Field;
	// The one seam: the tenant field is on every TenantOwned document, which
	// the generic filter types cannot see.
	const ctx: TenantContext<Def> = {
		c: collection as unknown as TypedCollection<Def>,
		name: (collection.definition as { name: string }).name,
		field,
		tenantId,
	};
	const scope: Scoped<Def, Field> = {
		tenantId,
		field,
		findById: (id, o) => reads.findById(ctx, id, o),
		getById: (id, o) => reads.getById(ctx, id, o),
		findFirst: (filter, o) => reads.findFirst(ctx, filter, o),
		findMany: (o) => reads.findMany(ctx, o),
		count: (filter, o) => reads.count(ctx, filter, o),
		exists: (filter, o) => reads.exists(ctx, filter, o),
		paginateByCursor: (o) => reads.paginateByCursor(ctx, o),
		create: (values) => writes.create(ctx, values),
		createMany: (values) => writes.createMany(ctx, values),
		update: (id, patch, o) => writes.update(ctx, id, patch, o),
		delete: (id) => writes.remove(ctx, id),
		deleteMany: (filter) => writes.deleteMany(ctx, filter),
		hardDeleteMany: (filter) => writes.hardDeleteMany(ctx, filter),
		updateMany: (filter: unknown, patch: unknown, o?: object) =>
			writes.updateMany(ctx, filter, patch, o),
		// Only a collection with a soft delete has one: the type says which.
		restore: ((id: IdOf<Def> | string) => writes.restore(ctx, id)) as Scoped<
			Def,
			Field
		>['restore'],
	};
	return scope;
}
