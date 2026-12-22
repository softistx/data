# Aggregation

Three helpers for what comes up most — distinct values, counts per group,
related documents — typed by the schema and leaving soft-deleted documents
out, as every read does. Any other pipeline that only reads is
[`aggregateRead`](#aggregateread); `.aggregate()` is the driver's own, on the
collection too.

```ts
import { getCollection } from '@softistx/mongo';
import { members, teams } from './collections';

const collection = getCollection(db, members);

await collection.distinct('level');                 // ['junior', 'senior']
await collection.groupBy('level', { measures: { average: { avg: 'score' } } });
await collection.populate(await collection.findMany(), {
	team: { from: getCollection(db, teams), by: 'teamId' },
});
```

All three take `withDeleted: true` to keep soft-deleted documents in.

## `distinct`

The distinct values of a field among the documents that match. An array
field gives its elements, in the server's order, and never `undefined`.

```ts
await collection.distinct('level');                        // every level
await collection.distinct('tags', { teamId });             // among one team's members
await collection.distinct('level', {}, { withDeleted: true });
```

It takes no collation and no hint; `raw.distinct` is the driver's own, which
does — and which does not filter soft-deleted documents out.

```ts
distinct<K extends FieldOf<Def>>(
	field: K,
	filter?: FilterOf<Def>,
	options?: ReadOptions,
): Promise<DistinctOf<Def, K>[]>;
```

## `groupBy`

Each group's `key`, its `count`, and the measures asked for.

```ts
const byStatus = await getCollection(db, orders).groupBy('status', {
	filter: { createdAt: { $gte: monthStart } },
	measures: {
		total: { sum: 'amount' },
		average: { avg: 'amount' },
		last: { max: 'createdAt' },
	},
});
// [{ key: 'paid', count: 12, total: 4310, average: 359.2, last: Date }, …]
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `measures` | `Record<string, Measure>` | `{}` | one of `sum`, `avg`, `min`, `max` per name |
| `filter` | `FilterOf<Def>` | `{}` | which documents to group |
| `sort` | `'count' \| 'key'` | `'count'` | the largest groups first, ties by key — or by key |
| `limit` | `number` | — | keep the first groups |
| `withDeleted` | `boolean` | `false` | |

`sum` and `avg` take numeric fields, `min` and `max` any field; a measure may
not be called `key`, `count` or `_id`. Documents without the grouped field
are one group, keyed `null`. A group whose measured field is missing
everywhere sums to `0` and averages to `null`.

```ts
// @ts-expect-error a name is not a number
await collection.groupBy('level', { measures: { n: { sum: 'name' } } });
// @ts-expect-error `count` is the group's own
await collection.groupBy('level', { measures: { count: { sum: 'score' } } });
```

A bad measure, `sort` or `limit` rejects with a `TypeError` — as every method
here rejects rather than throws.

```ts
groupBy<K extends FieldOf<Def>, const M extends Measures<Def>>(
	field: K,
	options?: GroupByOptions<Def, M>,
): Promise<Group<Def, K, M>[]>;
```

## `aggregateRead`

Any pipeline that only reads, with the soft-delete filter kept and no way to
write. It puts a `$match` on the live documents **first** (unless
`withDeleted: true`), refuses `$out` and `$merge`, and runs in the
collection's session, so inside `withTransaction` it sees the transaction's
own writes. The result type is the generic you give.

```ts
const perMonth = await events.aggregateRead<{ _id: Date; n: number }>([
	{
		$group: {
			_id: { $dateTrunc: { date: '$createdAt', unit: 'month', timezone: 'Europe/Paris' } },
			n: { $sum: 1 },
		},
	},
	{ $sort: { _id: 1 } },
]);

await events.aggregateRead([{ $sort: { createdAt: -1 } }, { $limit: 5 }]);
// no generic: the collection's documents
```

| Option | Type | Effect |
| --- | --- | --- |
| `withDeleted` | `boolean` | keep soft-deleted documents: no `$match` is added |
| `allowDiskUse`, `maxTimeMS`, `collation`, `hint`, `comment` | the driver's | passed as they are |

- **The guarantee is: no writes, and the soft-delete filter on this
  collection's root documents.** Nothing more.
  - **`$out` and `$merge` are refused at any depth**: at the top, in every
    branch of a `$facet`, and in the `pipeline` of a `$lookup` or a
    `$unionWith`. It rejects with a [`WriteStageError`](errors.md)
    (`code: 'WRITE_STAGE'`, with `stage` and `path`, a position such as
    `pipeline[1].$facet{0}[2]`, never a name or a value) before anything is
    sent. A pipeline that must write goes through the driver's `aggregate`.
    It is a **run-time** check; the types do not refuse a `$out` literal.
  - **A stage must be a plain object.** A `Map`, a class instance or an
    object with `toBSON` along the stages (also inside `$facet` and
    sub-pipelines) is refused as a `WriteStageError` with `stage:
    '(opaque)'`, because the driver would write it as something else. The
    pipeline sent is the copy that was checked.
  - **Only the root documents are filtered.** `$lookup`, `$graphLookup` and
    `$unionWith` read any collection, **this one included**: a
    `$unionWith: 'users'` on `users` brings the soft-deleted documents
    back. Put the soft-delete condition in their own `pipeline`.
  - **There is no tenant scope**: `aggregateRead` is not on a
    `scopeToTenant` scope and adds no tenant `$match`.
  - **An exposed pipeline still needs your allow-list.** If a pipeline comes
    from a client, check its stages and every `from` / `coll` name against
    an allow-list of your own; this method does not know which collections
    a caller may read.
- **Options** are the five above and `withDeleted`; any other key (`out`,
  `let`, `explain`, `raw`, `session`…) is a `TypeError` naming the call,
  because the driver would turn some of them into a stage or leave the
  session. The session is the collection's.
- **A stage that must come first** (`$geoNear`, `$searchMeta`,
  `$listSearchIndexes`, `$documents`, `$collStats`, `$indexStats`,
  `$planCacheStats`) cannot follow the added `$match`: the server refuses it.
  Pass `withDeleted: true` and put the soft-delete condition in the stage's
  own `query`/`filter`. A top-level `$changeStream` is a `TypeError` (its
  cursor never ends; use `onChange`).
- **`$search`, `$vectorSearch`, `$scoreFusion` and `$rankFusion` are the
  exception**: when one of them opens the pipeline, the soft-delete `$match`
  goes right after it, and the fusion stages' `input.pipelines` are checked for
  `$out` and `$merge` like a `$facet`. See [Search and vector
  search](search.md), with `withScore` and `Scored` for the score.
  Without a mongot the call rejects with a `SearchUnavailableError`.
- The results are what the server returns: no schema parse, no `id`, and
  stored values such as `ObjectId` and `Date` as the driver reads them.

```ts
// Soft-deleted documents kept, for an audit count:
await events.aggregateRead([{ $count: 'n' }], { withDeleted: true });
```

```ts
aggregateRead<R extends Document = ReadDocumentOf<Def>>(
	pipeline: readonly Document[],
	options?: AggregateReadOptions,
): Promise<R[]>;
```

## `populate`

Documents you already have, with their related documents under each
relation's name — **one query per relation**, however many documents there
are.

```ts
const found = await collection.findMany({ limit: 50 });

const withRelations = await collection.populate(found, {
	team: { from: teamsCollection, by: 'teamId' },          // a team, or null
	mentors: { from: collection, by: 'mentorIds' },         // a list field gives a list, in its order
	mentees: { from: collection, on: 'mentorIds' },         // the members that point to this one
});

withRelations[0]?.team?.name;
withRelations[0]?.mentees.length;
```

| Key | Type | Effect |
| --- | --- | --- |
| `from` | a bound collection | where the related documents are read |
| `by` | a field of **these** documents | follows it: a list field gives a list (`[]` when missing), any other a document or `null` |
| `on` | a field of the **related** documents | gathers the ones that point back |
| `withDeleted` | `boolean` | keep soft-deleted related documents |

The related collection reads as it always does — its session, its soft
delete. Pass `withSession(session)` inside a
[transaction](transactions.md):

```ts
await withTransaction(client, async (session) => {
	const scoped = collection.withSession(session);
	return scoped.populate(await scoped.findMany(), {
		team: { from: teamsCollection.withSession(session), by: 'teamId' },
	});
});
```

`populate` returns copies and leaves your documents alone. Ids are matched by
value, whatever their type: an `ObjectId`, a date, an embedded document.

```ts
// @ts-expect-error `name` is not a reference to teams
await collection.populate(found, { team: { from: teamsCollection, by: 'name' } });
// @ts-expect-error `name` is already a field of the document
await collection.populate(found, { name: { from: teamsCollection, by: 'teamId' } });
```

Two traps:

- **It matches ids by type, not by collection.** Any `ObjectId` field can
  point to any collection keyed by `ObjectId`; the type checks the kind of
  id, and nothing more can. A `by` naming the wrong collection compiles and
  finds nothing.
- **Its `$in` holds every id at once.** A page of ten thousand documents
  makes a filter of ten thousand ids: [page](pagination.md) first, then
  populate.

```ts
populate<Doc extends ReadDocumentOf<Def>, const R>(
	documents: readonly Doc[],
	relations: R & Relations<Def, R>,
): Promise<Populated<Def, Doc, R>[]>;
```

## Everything else

The driver's aggregation is on the same object, and `raw` is its collection:
neither filters soft-deleted documents out, and neither reads the strings
that arrive from outside. On a collection bound with `withSession`,
`.aggregate()` runs in that session unless you pass another.

```ts
await collection.aggregate([
	{ $match: { deletedAt: null } },
	{ $group: { _id: '$teamId', n: { $sum: 1 } } },
]).toArray();
```

There is no pipeline builder here, on purpose: the helpers above cover the
common cases, and `.aggregate()` is the driver's own, given only the bound
session.

## Next

- [Pagination](pagination.md) — pages to populate.
- [Documents](documents.md) — `raw`, and what it does not do for you.
