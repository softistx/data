import type { ObjectId } from 'mongodb';
import type {
	CursorPaginateOptions,
	FilterOf,
	FindFirstOptions,
	FindManyOptions,
	ManyPatch,
	NewOf,
	Patch,
	ReadOptions,
	TypedCollection,
} from '../collection/types';
import type { IdOf, ReadDocumentOf } from '../definition/define-collection';
import { NotFoundError } from '../errors/data-error';
import type { CursorPage } from '../pagination/page';
import { DEFAULT_TENANT_FIELD } from './owned';
import { patchTouches } from './patch-paths';

/** A definition whose documents carry `Field` as an ObjectId. */
export type TenantOwned<
	Def,
	Field extends string = typeof DEFAULT_TENANT_FIELD,
> = ReadDocumentOf<Def> extends { [P in Field]: ObjectId } ? Def : never;

// The omit distributes over `Patch`'s union, so the operator form (`$set`,
// `$inc`...) stays; a tenant field inside an operator, or in an object the
// types did not check, is refused at run time.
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
	readonly field: string;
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
	count(filter?: FilterOf<Def>, options?: ReadOptions): Promise<number>;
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
	update(
		id: IdOf<Def> | string,
		patch: ScopedPatch<Def, Field>,
	): Promise<ReadDocumentOf<Def>>;
	delete(id: IdOf<Def> | string): Promise<ReadDocumentOf<Def>>;
	deleteMany(filter: FilterOf<Def>): Promise<number>;
	/**
	 * A real delete of every document of this tenant the filter matches,
	 * archived ones included, on a collection with a soft delete. Returns how many.
	 */
	hardDeleteMany(filter: FilterOf<Def>): Promise<number>;
	/**
	 * Patches every document of this tenant the filter matches: live ones, or
	 * archived ones too with `withDeleted`. That one is bookkeeping on an
	 * archive: it takes `$addToSet` and `$pull` only (a `TypeError` otherwise)
	 * and goes through the driver, so it skips the stamps and the lock.
	 * Returns how many changed.
	 */
	updateMany(
		filter: FilterOf<Def>,
		patch: ScopedManyPatch<Def, Field>,
		options?: ReadOptions,
	): Promise<number>;
	/** Restores a soft-deleted document of this tenant; another tenant's, or none, is a `NotFoundError`. */
	restore(id: IdOf<Def> | string): Promise<ReadDocumentOf<Def>>;
}

/**
 * Throws a `TypeError` when a patch writes or removes the tenant field: as a
 * field, under any operator, or as either side of a `$rename`. With `_id`
 * immutable too, a document never leaves its tenant, so checking the tenant
 * before a write by id is enough.
 */
export function refuseTenantField(
	patch: unknown,
	field: string = DEFAULT_TENANT_FIELD,
): void {
	if (patchTouches(patch, field)) {
		throw new TypeError(
			`A document's ${field} is immutable: a scoped write never changes it`,
		);
	}
}

// Patches archived documents too, through the driver: `$addToSet` and `$pull`
// only, so a stale write cannot overwrite what an archive carried.
async function bookkeep<Def>(
	c: TypedCollection<Def>,
	filter: FilterOf<Def>,
	patch: object,
): Promise<number> {
	const operators = Object.keys(patch);
	if (
		operators.length === 0 ||
		operators.some((op) => op !== '$addToSet' && op !== '$pull')
	) {
		throw new TypeError(
			'updateMany with withDeleted takes $addToSet and $pull only',
		);
	}
	const result = await c.raw.updateMany(filter as never, patch as never, {
		...(c.session && { session: c.session }),
	});
	return result.modifiedCount;
}

/**
 * Binds a collection to one tenant. Every filter gets the tenant field set to
 * `tenantId` (overriding any caller value), `create`/`createMany` stamp it
 * after the spread, a write by id checks ownership first, a patch touching the
 * field is refused, and cursors are bound to the tenant.
 */
export function scoped<
	Def,
	const Field extends string = typeof DEFAULT_TENANT_FIELD,
>(
	collection: TypedCollection<TenantOwned<Def, Field>>,
	tenantId: ObjectId,
	options: ScopedOptions<Field> = {},
): Scoped<Def, Field> {
	const field: string = options.field ?? DEFAULT_TENANT_FIELD;
	// The casts below are the scope's one seam: the tenant field is on every
	// TenantOwned document, which the generic filter types cannot see.
	const c = collection as unknown as TypedCollection<Def>;
	const within = (filter: FilterOf<Def> = {} as FilterOf<Def>) =>
		({ ...filter, [field]: tenantId }) as FilterOf<Def>;
	const stamp = (values: object) =>
		({ ...values, [field]: tenantId }) as NewOf<Def>;
	const byId = (id: IdOf<Def> | string) =>
		within({ _id: id } as unknown as FilterOf<Def>);

	// The document `id` names, in this tenant, or a NotFoundError: a write by id
	// checks the tenant first, since the collection's own by-id writes do not
	// filter. A restore looks among the archived too.
	const owned = async (id: IdOf<Def> | string, readOptions?: ReadOptions) => {
		const found = await c.findFirst(byId(id), readOptions);
		if (!found) {
			throw new NotFoundError(
				`No document ${String(id)} in tenant ${tenantId.toHexString()}`,
			);
		}
		return found;
	};

	return {
		tenantId,
		field,
		findById: (id, readOptions) => c.findFirst(byId(id), readOptions),
		getById: owned,
		findFirst: (filter, readOptions) =>
			c.findFirst(within(filter), readOptions),
		findMany: (opts = {}) =>
			c.findMany({ ...opts, filter: within(opts.filter) }),
		count: (filter, readOptions) => c.count(within(filter), readOptions),
		exists: (filter, readOptions) => c.exists(within(filter), readOptions),
		paginateByCursor: (opts = {}) =>
			c.paginateByCursor({
				...opts,
				filter: within(opts.filter),
				scope: String(tenantId),
			}),
		create: (values) => c.create(stamp(values)),
		createMany: (values) => c.createMany(values.map(stamp)),
		update: async (id, patch) => {
			refuseTenantField(patch, field);
			await owned(id);
			return c.update(id, patch as Patch<Def>);
		},
		delete: async (id) => {
			await owned(id);
			return c.delete(id);
		},
		deleteMany: (filter) => c.deleteMany(within(filter)),
		hardDeleteMany: (filter) => c.hardDeleteMany(within(filter)),
		updateMany: async (filter, patch, readOptions = {}) => {
			refuseTenantField(patch, field);
			if (!readOptions.withDeleted) {
				return c.updateMany(within(filter), patch as ManyPatch<Def>);
			}
			return bookkeep(c, within(filter), patch);
		},
		restore: async (id) => {
			await owned(id, { withDeleted: true });
			return c.restore(id);
		},
	};
}
