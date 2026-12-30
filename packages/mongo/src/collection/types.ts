import type {
	ClientSession,
	CollationOptions,
	Db,
	Document,
	Collection as DriverCollection,
	Filter,
} from 'mongodb';
import type {
	DocumentOf,
	FieldOf,
	IdOf,
	ReadDocumentOf,
} from '../definition/define-collection';
import type {
	FixedOnUpdate,
	NewDocumentOf,
	StampNameOf,
	VersionNameOf,
} from '../definition/writable';
import type { CursorPage, Page, PageOptions } from '../pagination/page';
import type { SyncOptions, SyncReport } from '../sync/sync-collection';
import type {
	AggregateReadOptions,
	DistinctOf,
	Group,
	GroupByOptions,
	Measures,
	Populated,
	Relations,
} from './aggregation/types';
import type {
	ChangeHandler,
	ChangeOptions,
	ChangeSubscription,
} from './changes/types';
import type { AsGiven } from './coerce';
import type { CollectionHooks } from './hooks/types';
import type { OrderPathOf } from './paths';

export type OrderDirection = 'asc' | 'desc';

/**
 * A field of the documents, or a path into one. The tail of a path cannot be
 * checked — a schema says nothing about what is under an arbitrary key — but
 * its head must be a field, which is what catches a misspelt name.
 */
export type FieldPath<Def> = FieldOf<Def> | `${FieldOf<Def>}.${string}`;

/** The fields whose type is a number, for `$inc` and `$mul`. */
type NumericFieldsOf<Doc> = {
	[K in keyof Doc]: NonNullable<Doc[K]> extends number ? K : never;
}[keyof Doc] &
	string;

/** The fields whose type is an array, for `$push` and `$addToSet`. */
type ArrayFieldsOf<Doc> = {
	[K in keyof Doc]: NonNullable<Doc[K]> extends readonly unknown[] ? K : never;
}[keyof Doc] &
	string;

type ElementOf<T> =
	NonNullable<T> extends readonly (infer Element)[] ? Element : never;

/** A sort, keyed on the schema's fields. */
export type SortOf<Def> = {
	[Field in FieldPath<Def>]?: 1 | -1 | 'asc' | 'desc';
};

/** What a projection may hold beside `0` and `1`. */
export type ProjectionOperator =
	| { $slice: number | [number, number] }
	| { $elemMatch: Record<string, unknown> }
	| { $meta: string };

/**
 * A projection, keyed on the schema's fields. It says what is sent over the
 * wire; it does not narrow the type of the documents, because the driver
 * cannot either — a projected read is typed as the whole document.
 */
export type ProjectionOf<Def> = {
	[Field in FieldPath<Def>]?: 0 | 1 | boolean | ProjectionOperator;
};

/** The actor's type under one name, or `never` when there is no such field. */
type ActorUnder<Doc, Name> = Name extends keyof Doc
	? NonNullable<Doc[Name]>
	: never;

/**
 * Who is writing: the type the schema gives the first actor field there is.
 *
 * It reads the names off the definition rather than spelling `'createdBy'`,
 * because the option may have renamed the field. Looking for the default name
 * made `actors: { createdBy: 'openedBy' }` resolve to `never`, which quietly
 * made `as()` uncallable on a collection that has an actor.
 *
 * A collection with none of the three has no actor to stamp, and `as` cannot
 * be called on it at all.
 */
export type ActorOf<Def> = Def extends {
	stamps: { createdBy: infer C; updatedBy: infer U; deletedBy: infer D };
}
	? [ActorUnder<DocumentOf<Def>, C>] extends [never]
		? [ActorUnder<DocumentOf<Def>, U>] extends [never]
			? ActorUnder<DocumentOf<Def>, D>
			: ActorUnder<DocumentOf<Def>, U>
		: ActorUnder<DocumentOf<Def>, C>
	: never;

/** A field an update may write — any but the stamps the collection keeps. */
export type WritableFieldOf<Def> = Exclude<FieldOf<Def>, FixedOnUpdate<Def>>;

/** A writable field, or a path into one. */
export type WritablePath<Def> =
	| WritableFieldOf<Def>
	| `${WritableFieldOf<Def>}.${string}`;

/**
 * A field an update may take away, with `$unset` or `$rename`: a writable
 * one, but not the updated stamp, which every update sets.
 */
export type RemovablePath<Def> =
	| Exclude<WritableFieldOf<Def>, StampNameOf<Def, 'updatedAt'>>
	| `${WritableFieldOf<Def>}.${string}`;

/** What `$set` takes: a field's own type, or anything under a path. */
export type SetOf<Def> = {
	[Field in WritablePath<Def>]?: Field extends keyof DocumentOf<Def>
		? AsGiven<DocumentOf<Def>[Field]>
		: unknown;
};

/**
 * MongoDB's update operators, keyed on the schema.
 *
 * The driver's own `UpdateFilter` is intersected with `Document`, whose index
 * signature accepts every key — `$set: { nope: 1 }` included — and `Omit`
 * cannot take that back, since omitting a literal key from an index signature
 * leaves the index signature. So the operators are declared here instead. One
 * this does not name is a reason to reach for `raw`, which is the driver's own
 * collection, untouched.
 */
export interface UpdateOperators<Def> {
	$set?: SetOf<Def>;
	$setOnInsert?: SetOf<Def>;
	$unset?: { [Field in RemovablePath<Def>]?: '' | 1 | true };
	$inc?: {
		[Field in
			| Exclude<NumericFieldsOf<DocumentOf<Def>>, FixedOnUpdate<Def>>
			| `${WritableFieldOf<Def>}.${string}`]?: number;
	};
	$mul?: {
		[Field in
			| Exclude<NumericFieldsOf<DocumentOf<Def>>, FixedOnUpdate<Def>>
			| `${WritableFieldOf<Def>}.${string}`]?: number;
	};
	$min?: SetOf<Def>;
	$max?: SetOf<Def>;
	$rename?: { [Field in RemovablePath<Def>]?: RemovablePath<Def> };
	$currentDate?: {
		[Field in WritablePath<Def>]?: true | { $type: 'date' | 'timestamp' };
	};
	$push?: PushOf<Def>;
	$addToSet?: PushOf<Def>;
	$pull?: { [Field in WritablePath<Def>]?: unknown };
	$pullAll?: { [Field in WritablePath<Def>]?: readonly unknown[] };
	$pop?: { [Field in WritablePath<Def>]?: 1 | -1 };
}

/** What `$push` and `$addToSet` take: an element of the array, or `$each`. */
export type PushOf<Def> = {
	[Field in Exclude<ArrayFieldsOf<DocumentOf<Def>>, FixedOnUpdate<Def>>]?:
		| AsGiven<ElementOf<DocumentOf<Def>[Field]>>
		| {
				$each: readonly AsGiven<ElementOf<DocumentOf<Def>[Field]>>[];
				$position?: number;
				$slice?: number;
				$sort?: 1 | -1 | Record<string, 1 | -1>;
		  };
	// An index signature cannot be optional, so the paths are a mapped type.
} & { [Path in `${WritableFieldOf<Def>}.${string}`]?: unknown };

/** The document's fields an update may write. */
export type WritableDocumentOf<Def> = Omit<
	AsGiven<DocumentOf<Def>>,
	FixedOnUpdate<Def>
>;

/**
 * The version the document must still be at, under the version field's own
 * name. It is checked, not written: the collection raises the version itself.
 */
export type ExpectedVersion<Def> = { [K in VersionNameOf<Def>]?: number };

/** The stamps an update may not write, each refused by name. */
type FixedFields<Def> = {
	[K in Exclude<FixedOnUpdate<Def>, VersionNameOf<Def>>]?: never;
};

/**
 * What an upsert writes: the document's own fields, each optional.
 *
 * Fields only — no operators. An upsert is sent as an aggregation pipeline,
 * where MongoDB's update operators have no meaning, and the two ways of
 * saying a write would not read the same. The stamps the collection keeps
 * are refused here as they are in a patch.
 */
export type UpsertOf<Def> = Partial<WritableDocumentOf<Def>> & {
	[K in FixedOnUpdate<Def>]?: never;
};

/**
 * What an update writes: the document's own fields, checked against the
 * schema, or MongoDB's operators for what they cannot say — and, either way,
 * the version it expects, when the collection keeps one.
 *
 * ```ts
 * await tickets.update(id, { subject: 'x', revision: 3 }); // only at revision 3
 * ```
 *
 * The stamps the collection keeps are not writable: `createdAt` never moves,
 * and `deletedAt`, the version and the actors are the collection's own.
 * `updatedAt` may be given, and is set to now otherwise.
 */
export type Patch<Def> = ExpectedVersion<Def> &
	FixedFields<Def> &
	// `undefined` is accepted for a field, and dropped like any `undefined`
	// value: a validated body's optional fields are typed that way.
	(
		| {
				[K in keyof WritableDocumentOf<Def>]?:
					| WritableDocumentOf<Def>[K]
					| undefined;
		  }
		// Forbidding the document's own fields on this branch is what makes a
		// mistyped patch fail both of them rather than falling through to this
		// one.
		| (UpdateOperators<Def> & {
				[K in keyof WritableDocumentOf<Def>]?: never;
		  } & {
				// `id` is computed from `_id` and stored nowhere, so writing it is
				// always a mistake — one this branch would otherwise wave
				// through, since it is no field of the document.
				id?: never;
		  })
	);

/**
 * What `updateMany` writes: a patch with no expected version, which one
 * version could not say for many documents.
 */
export type ManyPatch<Def> = Patch<Def> & {
	[K in VersionNameOf<Def>]?: never;
};

/** What `updateMany` writes on archived documents: `$addToSet` and `$pull` only. */
export type BookkeepingPatch<Def> = Pick<
	UpdateOperators<Def>,
	'$addToSet' | '$pull'
>;

/**
 * What `update` and `updateMany` take beside the patch. Not the driver's
 * `UpdateOptions`, which `raw.updateOne` takes.
 */
export interface UpdateOptions {
	/**
	 * `false` makes the update silent: the audit stamps (the version,
	 * `updatedAt`, `updatedBy`) are left as they were, and no `after` hook
	 * runs, so nothing in this process is told. The `before` hooks still run,
	 * with `context.audit === false`. The write still runs in the
	 * collection's session and is coerced like any other. MongoDB's own change
	 * stream still sees the write. Default `true`.
	 */
	audit?: boolean | undefined;
	/** Not an option: bind the collection with `withSession(session)`. */
	session?: never;
}

export interface ReadOptions {
	/** Include soft-deleted documents. Ignored without a `deletedAt` field. */
	withDeleted?: boolean | undefined;
}

export interface CountOptions extends ReadOptions {
	/**
	 * Stops counting at this many matches, so the answer is at most `limit`.
	 * A whole number of at least 1, else a `RangeError`; without it every
	 * match is counted.
	 */
	limit?: number | undefined;
}

export interface FindFirstOptions<Def> extends ReadOptions {
	sort?: SortOf<Def>;
	/**
	 * A collation for this query: the sort and every comparison of the filter
	 * use it (`{ locale: 'en', strength: 2 }` sorts and compares
	 * case-insensitively). An index declared with the same collation serves
	 * the query.
	 */
	collation?: CollationOptions | undefined;
	projection?: ProjectionOf<Def>;
}

/**
 * A filter, with the strings the collection reads for you allowed in it.
 *
 * `AsGiven` widens exactly two field types — an `ObjectId` also takes its
 * 24-hex string, a `Date` also takes a date string — so this says what the
 * collection accepts rather than what it stores. Every method that takes one
 * of these coerces it; `onChange` and `raw` do not, and take the driver's
 * `Filter` unchanged.
 */
export type FilterOf<Def> = Filter<AsGiven<DocumentOf<Def>>>;

/**
 * What a create takes, with the same two widenings as `FilterOf`: the
 * schema's own input type, and a string wherever the collection reads one.
 */
export type NewOf<Def> = AsGiven<NewDocumentOf<Def>>;

export interface FindManyOptions<Def> extends FindFirstOptions<Def> {
	filter?: FilterOf<Def>;
	limit?: number;
	skip?: number;
}

export interface PaginateOptions<Def> extends PageOptions, ReadOptions {
	filter?: FilterOf<Def>;
	/** Default `{ _id: 1 }`, so that pages are stable. */
	sort?: SortOf<Def>;
	/** The collation of the sort and the filter, as in `findMany`. */
	collation?: CollationOptions | undefined;
}

export interface CursorPaginateOptions<Def> extends ReadOptions {
	/** The `nextCursor` of the previous page. Omit it for the first page. */
	after?: string | null | undefined;
	/** Documents per page. Default `20`, at most `maxPageSize`. */
	limit?: number;
	filter?: FilterOf<Def>;
	/** The field or dotted path to page along; `_id` breaks ties. Default `_id`. */
	orderBy?: OrderPathOf<Def>;
	/** Default `'asc'`. */
	direction?: OrderDirection;
	/**
	 * A collation for the sort and for the keyset comparison that resumes after
	 * `after` (`{ locale: 'en', strength: 2 }` pages case-insensitively). Give
	 * every page of one list the same collation.
	 */
	collation?: CollationOptions | undefined;
	/**
	 * Binds the cursor to one list (a tenant, a filter). A cursor written with
	 * another scope, or without one, is refused with an `InvalidCursorError`,
	 * and so is a scoped cursor given to a call without one. Only a hash of it
	 * enters the cursor, so it never shows in the cursor nor in an error
	 * message. It binds, it does not authenticate: the cursor is encoded, not
	 * signed, and anyone who knows the scope can compute the hash.
	 */
	scope?: string | undefined;
}

/**
 * `Yes` when the definition keeps that stamp, `No` when it has none.
 *
 * It reads the literal names `defineCollection` put on the definition. A
 * definition typed loosely — `AnyCollectionDefinition`, or `never` inside this
 * package — has `string | false` there, and gets `Yes`: only a definition that
 * is known to lack the stamp is refused.
 */
export type IfStamp<Def, Kind extends string, Yes, No> = [Def] extends [never]
	? Yes
	: [
				Def extends { stamps: { [K in Kind]: infer Name } } ? Name : string,
			] extends [false]
		? No
		: Yes;

export interface CollectionOptions<Def> {
	/**
	 * Soft delete through the soft-delete field. Default: on when the
	 * collection has one. `false` makes `delete` a real delete; a collection
	 * with no such field takes `false` only.
	 */
	softDelete?: IfStamp<Def, 'deletedAt', boolean, false>;
	/**
	 * Set the updated stamp on every update that does not set it. Default: on
	 * when the collection has one; a collection without takes `false` only.
	 */
	touchUpdatedAt?: IfStamp<Def, 'updatedAt', boolean, false>;
	/**
	 * Raise the version by one on every update. Default: on when the
	 * collection has a version field; one without takes `false` only.
	 * An expected version in a patch needs it.
	 */
	optimisticLock?: IfStamp<Def, 'version', boolean, false>;
	/**
	 * Check documents against the schema before writing them, which is also
	 * what fills their defaults. Default `'parse'`. `'off'` sends them as they
	 * are — and then nothing fills `_id`, `createdAt` or `version`.
	 */
	validate?: 'parse' | 'off';
	/**
	 * Read a string as the `ObjectId` or `Date` its field holds, in filters
	 * and in writes alike. Default `true`.
	 *
	 * A 24-character hex string becomes an `ObjectId`, a date a `Date` can
	 * parse becomes a `Date`, and anything else is handed on untouched for the
	 * schema to refuse with its own message. It is on by default because a
	 * string is never a valid value for either field: `false` only turns a
	 * `find({ _id: '507f…' })` that finds the document back into one that
	 * silently matches nothing.
	 */
	coerce?: boolean;
	/** The largest `pageSize` or `limit` a page may ask for. Default `100`. */
	maxPageSize?: number;
	/**
	 * The `scope` of every `paginateByCursor` call that gives none, so a host
	 * that binds every list to one tenant writes it once. A call's own `scope`
	 * outranks it. Default: none. Cursors written without a scope are refused
	 * once it is set, as they are by any scoped call.
	 */
	cursorScope?: string | undefined;
	/** The session every operation runs in. `withSession` is how it is set. */
	session?: ClientSession | undefined;
	/** Who is writing, stamped into `createdBy`, `updatedBy` and `deletedBy`. */
	actor?: ActorOf<Def>;
	/** Which database, when `getCollection` is given a client rather than a `Db`. */
	db?: string;
	/**
	 * Sync the collection before the first operation, once per database.
	 *
	 * For tests and for development, where waiting on a deployment step is the
	 * thing in the way. It is **not** for production: `collMod` needs the
	 * `dbAdmin` role, and neither it nor an index build may run in a
	 * transaction. Use `syncAll` as a deployment step there.
	 *
	 * Only this package's own methods wait for it. `raw` and the driver's own
	 * methods are the escape hatch, and the escape hatch is not managed.
	 */
	autoSync?: boolean;
	/**
	 * Hooks around the writes, typed by the schema. An array runs each set in
	 * order — one for auditing, one for a tenant — with every `before` seeing
	 * what the previous one returned.
	 *
	 * `withSession` and `as` keep them.
	 */
	hooks?: CollectionHooks<Def> | readonly CollectionHooks<Def>[];
}

/**
 * What this package adds to a collection. The collection you are handed is
 * this **and** the driver's own `Collection`, so `aggregate`, `watch`,
 * `bulkWrite` and the rest are on it directly.
 */
export interface CollectionApi<Def> {
	readonly definition: Def;
	readonly db: Db;
	/**
	 * The driver's collection, untouched. It is where the three methods this
	 * one redefines still live — `raw.updateMany`, `raw.deleteMany` and
	 * `raw.count` — and where an update operator this package does not name
	 * can still be sent.
	 */
	readonly raw: DriverCollection<DocumentOf<Def>>;
	/** The session every operation of this collection runs in, if any. */
	readonly session: ClientSession | undefined;

	/**
	 * The same collection, bound to a session. MongoDB has no ambient session:
	 * without this, an operation inside a transaction runs outside it.
	 *
	 * It binds **this package's** methods and the driver's `aggregate`, which
	 * runs in the session unless the call gives its own. Every other driver
	 * method reached through the collection takes its session the driver's way,
	 * in its options.
	 */
	withSession(session: ClientSession | undefined): TypedCollection<Def>;
	/** The same collection, stamping this actor into the `*By` fields. */
	as(actor: ActorOf<Def>): TypedCollection<Def>;
	/** Creates the collection, its validator and its indexes. See `syncCollection`. */
	sync(options?: SyncOptions): Promise<SyncReport>;

	/**
	 * The document with this `_id`, or `undefined`. The id may be the string
	 * a route parameter carries, unless `coerce` is off.
	 */
	findById(
		id: IdOf<Def> | string,
		options?: ReadOptions,
	): Promise<ReadDocumentOf<Def> | undefined>;
	/** The document with this `_id`. Throws `NotFoundError`. */
	getById(
		id: IdOf<Def> | string,
		options?: ReadOptions,
	): Promise<ReadDocumentOf<Def>>;
	/** The first document that matches, or `undefined`. */
	findFirst(
		filter?: FilterOf<Def>,
		options?: FindFirstOptions<Def>,
	): Promise<ReadDocumentOf<Def> | undefined>;
	/** Every document that matches. */
	findMany(options?: FindManyOptions<Def>): Promise<ReadDocumentOf<Def>[]>;

	/** Checks the document against the schema, fills its defaults, inserts it. */
	create(values: NewOf<Def>): Promise<ReadDocumentOf<Def>>;
	/**
	 * The live document that matches, changed — or a new one, in one round
	 * trip, with no read to go stale in between. Two callers racing on the
	 * same key give one document and not two **when a unique index covers
	 * that key**; without one, MongoDB may insert twice.
	 *
	 * The filter's fields seed an insert, so it is checked as a write is:
	 * `upsert({ email }, { name })` gives a new document that `email`, and an
	 * existing one that `name`. A condition rather than a value, a field the
	 * schema does not have, a stamp the collection keeps, `$and`/`$or`, and a
	 * dotted path are each a `TypeError` naming the field.
	 *
	 * An insert lands what `create` would have landed — the schema's
	 * defaults, `createdAt`, `createdBy` and version 0 — and an update
	 * touches `updatedAt`, `updatedBy` and raises the version. Which of the
	 * two happened is told to `afterCreate` or `afterUpdate`.
	 *
	 * Because it must always be able to insert, a required field with no
	 * default has to be named on every call, matching or not.
	 */
	upsert(
		filter: FilterOf<Def>,
		values: UpsertOf<Def>,
	): Promise<ReadDocumentOf<Def>>;
	/** The same, in one insert. `[]` sends nothing. */
	createMany(values: readonly NewOf<Def>[]): Promise<ReadDocumentOf<Def>[]>;
	/** Updates the document with this `_id` and returns it. Throws `NotFoundError`. `{ audit: false }` is a silent update. */
	update(
		id: IdOf<Def> | string,
		patch: Patch<Def>,
		options?: UpdateOptions,
	): Promise<ReadDocumentOf<Def>>;
	/**
	 * Updates every document that matches, and returns how many changed. The
	 * driver's own `updateMany`, which returns an `UpdateResult` and takes no
	 * filter for granted, is `raw.updateMany`.
	 */
	updateMany(
		filter: FilterOf<Def>,
		patch: ManyPatch<Def>,
		options?: UpdateOptions & { withDeleted?: false | undefined },
	): Promise<number>;
	/**
	 * `{ withDeleted: true }` widens the match to archived documents, as
	 * bookkeeping (who carried a link): `$addToSet` and `$pull` only (a
	 * `TypeError` otherwise), with no stamp and no version. The hooks follow
	 * `audit` as on any `updateMany`.
	 */
	updateMany(
		filter: FilterOf<Def>,
		patch: BookkeepingPatch<Def>,
		options: UpdateOptions & { withDeleted: true },
	): Promise<number>;
	/**
	 * Deletes the document with this `_id` and returns it: a soft delete on a
	 * collection with `deletedAt`. Throws `NotFoundError`.
	 */
	delete(id: IdOf<Def> | string): Promise<ReadDocumentOf<Def>>;
	/** Deletes every document that matches, and returns how many. `raw.deleteMany` is the driver's. */
	deleteMany(filter: FilterOf<Def>): Promise<number>;
	/** A real delete, of a live or a soft-deleted document. */
	hardDelete(id: IdOf<Def> | string): Promise<ReadDocumentOf<Def>>;
	/** A real delete of every document that matches, soft-deleted ones included. */
	hardDeleteMany(filter: FilterOf<Def>): Promise<number>;
	/**
	 * Clears the soft-delete field and returns the document. Throws
	 * `NotFoundError`. A collection with no soft delete has nothing to restore,
	 * and the method cannot be called on it.
	 */
	restore: IfStamp<
		Def,
		'deletedAt',
		(id: IdOf<Def> | string) => Promise<ReadDocumentOf<Def>>,
		never
	>;

	/**
	 * Listens to the changes of this collection until `close()`, typed by its
	 * schema: `create`, `update`, `delete` — soft or hard — and `restore`.
	 *
	 * ```ts
	 * const subscription = users.onChange(async (change) => {
	 * 	if (change.type === 'create') await welcome(change.document.email);
	 * }, { events: ['create'] });
	 * await subscription.ready;
	 * ```
	 *
	 * It needs a replica set or a sharded cluster, as every change stream does.
	 */
	onChange(
		handler: ChangeHandler<Def>,
		options?: ChangeOptions<Def>,
	): ChangeSubscription;

	/**
	 * How many documents match, soft-deleted ones left out. The driver's
	 * `count` is `raw.count`, and `estimatedDocumentCount` is on this
	 * collection directly. `{ limit }` stops the count there: ask for
	 * `limit: 100` to know whether a badge should read "99+".
	 */
	count(filter?: FilterOf<Def>, options?: CountOptions): Promise<number>;
	/** Whether any document matches. */
	exists(filter: FilterOf<Def>, options?: ReadOptions): Promise<boolean>;
	/** One page of the documents that match, and how many there are. */
	paginate(options?: PaginateOptions<Def>): Promise<Page<ReadDocumentOf<Def>>>;
	/** One page of the documents that match, after a cursor. */
	paginateByCursor(
		options?: CursorPaginateOptions<Def>,
	): Promise<CursorPage<ReadDocumentOf<Def>>>;

	/**
	 * The distinct values of a field among the documents that match,
	 * soft-deleted ones left out. An array field gives its elements. The
	 * driver's `distinct` is `raw.distinct`.
	 */
	distinct<K extends FieldOf<Def>>(
		field: K,
		filter?: FilterOf<Def>,
		options?: ReadOptions,
	): Promise<DistinctOf<Def, K>[]>;

	/**
	 * The documents that match, grouped on a field: each group's `key`, its
	 * `count`, and the measures asked for.
	 *
	 * ```ts
	 * await orders.groupBy('status', { measures: { total: { sum: 'amount' } } });
	 * // [{ key: 'paid', count: 12, total: 4_310 }, …]
	 * ```
	 */
	groupBy<
		K extends FieldOf<Def>,
		const M extends Measures<Def> = Record<never, never>,
	>(field: K, options?: GroupByOptions<Def, M>): Promise<Group<Def, K, M>[]>;

	/**
	 * A read-only aggregation: the pipeline, behind a `$match` that leaves
	 * soft-deleted documents out (unless `withDeleted`), run in the
	 * collection's session. `$out` and `$merge` are refused at any depth,
	 * inside `$facet`, `$lookup` and `$unionWith` too, with a
	 * `WriteStageError`. The result type is the generic you give; it
	 * defaults to the collection's documents.
	 *
	 * ```ts
	 * await events.aggregateRead<{ _id: Date; n: number }>([
	 * 	{ $group: { _id: { $dateTrunc: { date: '$createdAt', unit: 'month' } }, n: { $sum: 1 } } },
	 * ]);
	 * ```
	 */
	aggregateRead<R extends Document = ReadDocumentOf<Def>>(
		pipeline: readonly Document[],
		options?: AggregateReadOptions,
	): Promise<R[]>;

	/**
	 * The documents given, with their related documents under each
	 * relation's name — one query per relation.
	 *
	 * ```ts
	 * const withAuthors = await posts.populate(found, {
	 * 	author: { from: users, by: 'authorId' },   // a user, or null
	 * 	comments: { from: comments, on: 'postId' }, // every comment on it
	 * });
	 * ```
	 */
	populate<Doc extends ReadDocumentOf<Def>, const R>(
		documents: readonly Doc[],
		relations: R & Relations<Def, R>,
	): Promise<Populated<Def, Doc, R>[]>;
}

/**
 * A collection: this package's methods, plus every method of the driver's own
 * `Collection` that they do not redefine.
 *
 * Four names are defined by both, and this package's win: `count`,
 * `distinct`, `updateMany` and `deleteMany`. The driver's are on `raw`.
 */
export type TypedCollection<Def> = CollectionApi<Def> &
	Omit<DriverCollection<DocumentOf<Def>>, keyof CollectionApi<Def>>;
