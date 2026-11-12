import type { ObjectId } from 'mongodb';
import { isRecord, requireFilter } from '../collection/filters';
import { touchedBy } from '../collection/touched-by';
import type {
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
import { NotFoundError } from '../errors/data-error';
import type { CursorPage } from '../pagination/page';
import { DEFAULT_TENANT_FIELD } from './owned';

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
	 * many changed. `{ withDeleted: true }` is the collection's bookkeeping on
	 * archived documents too: `$addToSet` and `$pull` only. An empty filter is
	 * a `TypeError`.
	 */
	updateMany(
		filter: FilterOf<Def>,
		patch: ScopedManyPatch<Def, Field>,
		options?: UpdateOptions & ReadOptions,
	): Promise<number>;
	/** Restores a soft-deleted document of this tenant; another tenant's, or none, is a `NotFoundError`. */
	restore: IfStamp<
		Def,
		'deletedAt',
		(id: IdOf<Def> | string) => Promise<ReadDocumentOf<Def>>,
		never
	>;
}

// Throws when a patch writes or removes the tenant field: as a field, under
// any operator, or as either side of a `$rename`. With `_id` immutable too, a
// document never leaves its tenant, so checking the tenant before a write by
// id is enough. The message names the call and the collection, never a value.
function refuseTenantField(
	collection: string,
	method: string,
	field: string,
	patch: unknown,
): void {
	if (isRecord(patch) && touchedBy(patch).written.has(field)) {
		throw new TypeError(
			`${method} on "${collection}": "${field}" is immutable, and a scoped write never changes it. Leave it out; a document never moves to another tenant`,
		);
	}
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
	const name = (collection.definition as { name: string }).name;
	// The casts below are the scope's one seam: the tenant field is on every
	// TenantOwned document, which the generic filter types cannot see.
	const c = collection as unknown as TypedCollection<Def>;
	const within = (filter: FilterOf<Def> = {} as FilterOf<Def>) =>
		({ ...filter, [field]: tenantId }) as FilterOf<Def>;
	const stamp = (values: object) =>
		({ ...values, [field]: tenantId }) as NewOf<Def>;
	const byId = (id: IdOf<Def> | string) =>
		within({ _id: id } as unknown as FilterOf<Def>);
	// The caller's own filter, before the tenant makes every filter non-empty.
	const nonEmpty = (method: string, filter: unknown) =>
		requireFilter({ name }, method, filter);

	// The document `id` names, in this tenant, or a NotFoundError: a write by
	// id checks the tenant first, since the collection's own by-id writes do
	// not filter. A restore looks among the archived too.
	const owned = async (
		method: string,
		id: IdOf<Def> | string,
		readOptions?: ReadOptions,
	) => {
		const found = await c.findFirst(byId(id), readOptions);
		if (!found) {
			throw new NotFoundError(
				`${method} on "${name}": no document ${String(id)} in this tenant`,
				{ collection: name, id },
			);
		}
		return found;
	};

	const scope = {
		tenantId,
		field,
		findById: (id, readOptions) => c.findFirst(byId(id), readOptions),
		getById: (id, readOptions) => owned('getById', id, readOptions),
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
		update: async (id, patch, updateOptions) => {
			refuseTenantField(name, 'update', field, patch);
			await owned('update', id);
			return c.update(id, patch as Patch<Def>, updateOptions);
		},
		delete: async (id) => {
			await owned('delete', id);
			return c.delete(id);
		},
		deleteMany: async (filter) => {
			nonEmpty('deleteMany', filter);
			return c.deleteMany(within(filter));
		},
		hardDeleteMany: async (filter) => {
			nonEmpty('hardDeleteMany', filter);
			return c.hardDeleteMany(within(filter));
		},
		updateMany: async (filter, patch, updateOptions) => {
			nonEmpty('updateMany', filter);
			refuseTenantField(name, 'updateMany', field, patch);
			return c.updateMany(
				within(filter),
				patch as ManyPatch<Def>,
				updateOptions,
			);
		},
		restore: async (id: IdOf<Def> | string) => {
			await owned('restore', id, { withDeleted: true });
			return (
				c as unknown as { restore(id: unknown): Promise<unknown> }
			).restore(id);
		},
	} as Partial<Scoped<Def, Field>>;
	return scope as Scoped<Def, Field>;
}
