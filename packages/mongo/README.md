# @softistx/mongo

An application's MongoDB in one object: a configuration checked once, the
clients it needs opened from it, and every collection typed on the database it
lives in — with its GridFS files beside them, in the same transactions.

```ts
import { defineMongo, openMongo } from '@softistx/mongo';
import * as collections from './models';   // every `defineCollection` of the app

export const mongo = await openMongo(
	defineMongo({ uri: process.env.MONGO_URI!, collections }),
);

const user = await mongo.db.users.create({ email: 'ada@example.com' });
const posts = await mongo.db.posts.findMany({ filter: { authorId: user._id } });
await mongo.db.command({ ping: 1 });         // the driver's Db, untouched
```

`mongo.db` is the driver's `Db` with the collections on it: `db.users` is the
typed collection `getCollection(db, users)` gives, and everything a `Db`
answers to is still there. Nothing else has to be wired: no `getCollection` at
each call site, no client to pass around, no session to thread by hand. The
[Wiring](#wiring) section below has the rest; the pieces `defineMongo` and
`openMongo` are made of are the rest of this page.

## The collections underneath

A typed MongoDB collection, from one Zod schema: the schema types every read
and write, and the same schema becomes the collection's `$jsonSchema`
validator, applied idempotently. On top of it, a collection with pagination,
transactions, optimistic locking, soft delete, audit stamps, and MongoDB's
errors turned into ones you can catch.

It wraps the official `mongodb` driver, which stays a peer dependency — and it
does not hide it: the driver's own methods are on the very same object, so
`aggregate`, `watch` and `bulkWrite` are always at hand.

## Install

`@softistx/mongo` is a public package on npm. It moved from
`@nxgt/mongo` (npm), which gets no new version: replace the name in your imports
and `package.json`.

```sh
bun add @softistx/mongo mongodb zod
```

`mongodb` (`>=7.6.0 <9`: driver 7 from 7.6, the first that fully supports MongoDB
9.0, and driver 8) and `zod` (>=4.6.5) are peer dependencies, so your application
decides their versions and there is only ever one copy of each. Driver 8 needs
Node.js 22.24 or later where the code runs on Node. `typescript` 6 or 7
is a required peer too, the range every `@nxgt` package accepts.

Server versions: MongoDB 8.0, 8.3 and 9.0 (the specs run on 9.0).

## Setup

```ts
import { MongoClient } from 'mongodb';
import { defineCollection, id } from '@softistx/mongo';
import { z } from 'zod';

export const users = defineCollection({
	name: 'users',
	schema: z.object({
		_id: id(),
		email: z.email(),
		name: z.string().nullable().default(null),
		loginCount: z.int().default(0),
	}),
	timestamps: true,
	softDelete: true,
	optimisticLock: true,
	actors: true,
	indexes: [{ key: { email: 1 }, unique: true, name: 'users_email_unique' }],
});

const client = await MongoClient.connect(process.env.MONGO_URL);
const db = client.db('app');
```

## Subpaths

| import | what it holds |
| --- | --- |
| `@softistx/mongo` | the collections: definitions, `getCollection`, the queries, change streams and the errors, and the [wiring](#wiring): `defineMongo`, `openMongo` and `discoverCollections`. Not migrations, and not files — those are the two subpaths below |
| `@softistx/mongo/migrations` | [migrations](#migrations): `defineMigration`, `migrate`, `rollback`, `migrationStatus`, `MigrationError`, `MigrationLockedError` |
| `@softistx/mongo/gridfs` | [files](#files): `defineBucket`, `getFiles`, `FileHandle`, `parseRange`, `resetBucketSync`, the option types `TypedPutOptions` and `PutOnceOptions`, and the errors it raises |
| `@softistx/mongo/search` | [text search](#text-search): `searchFilter`, `searchWords`, `searchKey`, `searchText`, `foldedPattern`, `escapeRegex` |

## Definition

`defineCollection` takes the collection's name, the Zod schema of its
documents, its indexes, and how its validator is applied.

An index is keyed on the schema's own fields, so an editor completes them and a
typo does not compile. A path into a field is allowed too, since that is how
MongoDB indexes a nested key. Everything else is the driver's own
`IndexDescription` — `unique`, `name`, `collation`, `expireAfterSeconds`,
`partialFilterExpression`:

```ts
indexes: [
	{ key: { email: 1 }, unique: true, name: 'users_email_unique' },
	{ key: { createdAt: -1 } },
	{ key: { 'address.city': 1 } },
	// @ts-expect-error there is no such field
	{ key: { emial: 1 } },
]
```

The schema is the one source of truth. `z.output` types what a read gives back,
`z.input` what a write takes: a field with a default — `_id`, `createdAt` —
is optional to write, and `create` fills it in. The stamps the collection
keeps itself are the exception: see [What a write may say](#what-a-write-may-say).

**A read does not parse, so it fills no default.** A document stored before the
field was added comes back without it, although its type says the field is
there:

```ts
// `flag: z.boolean().default(false)` was added after this document was stored
const item = await items.findFirst({ name: 'old' });
item?.flag; // undefined, typed boolean
```

Set the field on the old documents with a migration, or fall back where it is
read (`item.flag ?? false`): both are shown in
[Documents stored before a field](https://github.com/softistx/data/blob/develop/packages/mongo/docs/guide/collections.md#documents-stored-before-a-field).

### Stamps

Four options add fields to the schema and turn the behaviour that reads them
on. They are options rather than fields you spread in, because a field on its
own is only a field: adding `deletedAt` by hand never made `delete` soft.

| option | fields | what the collection does with them |
| --- | --- | --- |
| `timestamps` | `createdAt`, `updatedAt` | sets `updatedAt` on every update, but a [silent one](#silent-updates) |
| `softDelete` | `deletedAt` | `delete` sets it, reads leave those documents out |
| `optimisticLock` | `version` | raised on every update, but a silent one; one given in the patch is checked |
| `actors` | `createdBy`, `updatedBy`, `deletedBy` | stamped from `collection.as(actor)`, `updatedBy` not by a silent update |

Each one reads the same way: `true` for its fields under their default names,
`false` or absent for none, or an object naming them one by one. **Inside that
object an absent key means on, under its default name**; only `false` turns a
field off.

```ts
defineCollection({
	name: 'tickets',
	schema: z.object({ _id: id(), subject: z.string() }),
	timestamps: { createdAt: 'openedAt' },   // updatedAt keeps its name
	softDelete: { deletedAt: 'removedAt' },
	optimisticLock: { version: 'revision' },
	actors: { type: z.string(), createdBy: 'openedBy', deletedBy: false },
});
```

The name follows everywhere: the document's TypeScript type, the `$jsonSchema`
validator, the field `delete` writes, the field a read filters on, and the
fields an index may be keyed on. Nothing in the package spells a stamp's name
out, which is what makes a rename true rather than cosmetic.

`actors.type` is the actor's own Zod type — `z.string()`, a branded id, an
`objectId()` by default — and it is what `collection.as(actor)` takes.

The single-field builders are still there for a field with **no** behaviour
attached: `timestampField()`, `deletedAtField()`, `versionField()`,
`actorFieldOf(type)`, plus `id()` and `objectId()`.

#### What a write may say

The collection writes its stamps; a write says only what a caller can know.

| stamp | `create` | `update` | `updateMany` | `upsert` |
| --- | --- | --- | --- | --- |
| `createdAt` | an optional `Date` | refused | refused | refused |
| `updatedAt` | an optional `Date` | an optional `Date` | an optional `Date` | an optional `Date` |
| `version` | refused | the version expected, optional | refused | refused |
| `deletedAt` | refused | refused | refused | refused |
| `createdBy`, `updatedBy`, `deletedBy` | refused | refused | refused | refused |

`upsert`'s column is `update`'s: it is the one write that may insert and
still may not say `createdAt`, because nothing in it can know which half will
run. An import or a backfill that has to carry its own `createdAt` wants
`create`.

A timestamp left out is `new Date()`; one given — an import, a backfill — is
kept. The version in an update's patch is **not written**: it is the version
the document must still be at, under the name the collection gives it, and the
update raises it as every update does — except a [silent one](#silent-updates). `delete` and `restore` write
`deletedAt`, and `collection.as(actor)` the actors.

```ts
const ticket = await tickets.getById(id);
await tickets.update(id, { subject: 'b', revision: ticket.revision });
```

A refusal is a compile error, through any operator too (`$inc: { version: 1 }`,
`$unset: { deletedAt: '' }`, `$rename: { name: 'deletedAt' }`), and a
`TypeError` at runtime for a caller the types do not reach, before anything is
sent. `updatedAt` may be set but not taken away with `$unset` or `$rename`.
One refusal is runtime only: a version in the patch of a collection opened
with `optimisticLock: false`, since the types see the definition and not the
options. `raw` is the way to set a stamp by hand.

`validate: 'off'` does not parse, so the collection fills the stamps it keeps
itself — the ones a caller can no longer give.

### MongoDB's own collection options

`options` is what MongoDB is given when the collection is created, keyed on the
schema's fields where it names one:

```ts
defineCollection({
	name: 'readings',
	schema: z.object({ _id: id(), at: z.date(), sensor: z.string(), value: z.number() }),
	options: {
		timeseries: { timeField: 'at', metaField: 'sensor' },
		expireAfterSeconds: 7 * 24 * 3600,
	},
});

defineCollection({
	name: 'audit',
	schema: z.object({ _id: id(), message: z.string() }),
	options: { capped: { size: 64 * 1024, max: 1000 } },
});
```

`capped` is one object rather than MongoDB's three sibling keys, because the
server refuses `capped` without a `size`: here that is a compile error.
`collation`, `clusteredIndex` and `changeStreamPreAndPostImages` are the
driver's own.

A time-series collection gets **no validator**: MongoDB answers `'timeseries'
is not allowed with 'validator'`. The default turns itself off there, and
asking for one anyway throws where the definition is written rather than hours
later against a server.

## Sync

`sync` creates the collection with its validator, writes the validator when it
changed, creates the indexes that are missing, and rebuilds those whose options
changed. Run it twice and the second run sends nothing.

```ts
import { syncCollections } from '@softistx/mongo';

const reports = await syncCollections(db, [users, teams]);
// [{ name: 'users', created: true, validator: 'created',
//    indexes: { created: ['users_email_unique'], recreated: [], dropped: [], unchanged: [] } }]

// What a deploy would do, without doing it:
await syncCollections(db, [users, teams], { dryRun: true });
```

It is a deployment step, not a request-time one: writing a validator runs
`collMod`, which needs the `dbAdmin` role that an application's own user does
not have, and neither it nor an index build may run inside a transaction.

Search and vector-search indexes are declared beside the others and synced the
same way: `searchIndexes: [{ name, definition }, { name, type: 'vectorSearch',
definition: { fields: [{ type: 'autoEmbed', path: 'body', model: 'voyage-4' }] } }]`.
`sync` creates them, updates a changed definition in place (`updateSearchIndex`)
and reports them as `searchIndexes`; a server without mongot is reported
(`unavailable`), or refused with `requireSearch: true`. See
[Search and vector search](docs/guide/search.md).

`validation: { level: 'off' }` writes no validator at all, and removes one that
is already there. `{ action: 'warn' }` logs a document that fails instead of
refusing it, which is how a validator is rolled out onto a collection that is
already full.

### Every collection at once

Defining a collection registers it, so `syncAll` needs no list anyone has to
keep up to date — importing the module that defines a collection is what puts
it in:

```ts
import { syncAll } from '@softistx/mongo';
import './collections';            // the definitions

const reports = await syncAll(db);
```

It covers every definition the process has loaded. When one process holds the
collections of several databases, sync each database's own list with
`syncCollections(db, [users, teams])` instead.

### Options MongoDB cannot change

Most collection options are decided once. `sync` changes the few `collMod`
accepts — `capped.size`, `capped.max`, `expireAfterSeconds`, a time series'
granularity and bucket spans, `changeStreamPreAndPostImages` — and **throws**
on the rest, naming the option, what the collection has and what the definition
asks for:

```
sync: "logs" already exists with options MongoDB cannot change:
  capped: the collection has null, the definition asks for true
```

Making an existing collection capped, its collation and its clustered index are
among those. `dryRun: true` lists every difference at once instead of throwing
on the first.

Only what the definition actually asks for is compared, which is also why a
sync of an unchanged collection sends nothing: MongoDB fills its own defaults
in — a `collation: { locale: 'fr' }` comes back with eleven keys and a
`version` — and comparing those for equality would report a difference every
single time.

### Syncing from the collection, for tests and development

`autoSync` syncs once per database, before the first operation:

```ts
const collection = getCollection(db, users, { autoSync: true });
await collection.create({ email: 'ada@example.com' });   // the collection is there
```

It is **not** for production: `collMod` needs `dbAdmin`, and neither it nor an
index build may run in a transaction. Only this package's own methods wait for
it — `raw` and the driver's own methods are the escape hatch, and the escape
hatch is not managed. A test that drops its database between cases calls
`resetAutoSync(db)` alongside, or the next case would think a collection it can
no longer see is still in shape.

## Documents

```ts
import { getCollection } from '@softistx/mongo';

const collection = getCollection(db, users);   // a Db, or a MongoClient

const ada = await collection.create({ email: 'ada@example.com' });
// → { _id: ObjectId, id: '507f…', email, name: null, createdAt: Date, version: 0, … }

await collection.findById(ada._id);            // the document, or undefined
await collection.getById(ada._id);             // or NotFoundError
await collection.findFirst({ email: 'ada@example.com' });
await collection.findMany({ filter: { name: null }, sort: { createdAt: -1 }, limit: 10 });
await collection.count({ name: null });
await collection.count({ name: null }, { limit: 100 }); // at most 100: enough for a "99+" badge
await collection.exists({ email: 'ada@example.com' });

await collection.update(ada._id, { name: 'Ada' });             // checked field by field
await collection.update(ada._id, { $inc: { loginCount: 1 } }); // MongoDB's operators too
await collection.updateMany({ name: null }, { name: 'unknown' });
await collection.upsert({ email: 'ada@example.com' }, { name: 'Ada' }); // or insert — see Upsert

await collection.delete(ada._id);       // soft, on a schema with deletedAt
await collection.restore(ada._id);
await collection.hardDelete(ada._id);   // really gone
```

**The driver's collection is the same object.** Everything this package does
not wrap is on it directly — no `.collection` to go through:

```ts
await collection.aggregate([{ $group: { _id: '$teamId', n: { $sum: 1 } } }]).toArray();
collection.watch();
await collection.raw.distinct('email');   // `distinct` is this package's
await collection.bulkWrite([…]);
collection.collectionName;   // 'users'
```

Four names are defined by both, and this package's win. `count`, `updateMany`
and `deleteMany` return a number and require a filter, because a filter that
came out empty must not rewrite a collection; `distinct` leaves soft-deleted
documents out, as every read does. The driver's own are on
`raw`, which is its `Collection`, untouched:

```ts
await collection.updateMany({ name: null }, { name: 'x' });      // → number
await collection.raw.updateMany({}, { $set: { name: 'x' } });    // → UpdateResult
```

`raw` is also the way out for an update operator this package does not name.

`create` checks the document against the schema before sending it, which is
also what fills its defaults. `update` checks each field of a patch — the
driver's own `UpdateFilter` is intersected with `Document` and accepts any key
whatsoever, including a typo.

### Silent updates

`update` and `updateMany` take `{ audit: false }` as a last argument: the
version, `updatedAt` and `updatedBy` stay as they were and no `after` hook
runs; the `before` hooks still do, with `context.audit === false`. It still
runs in the collection's session and is coerced like any write.

```ts
await cards
	.withSession(session)
	.update(cardId, { $set: { linkedTo: otherId } }, { audit: false });
```

MongoDB's change stream still carries the write, and the lock does not see it.
The details are in [Documents](docs/guide/documents.md#silent-updates); the
Traps below list what to watch. `UpdateOptions` is this package's, not the
driver's.

`updateMany(filter, { $addToSet: ... }, { withDeleted: true })` also matches
archived documents: `$addToSet` and `$pull` only, no stamp, no version, and
the hooks follow `audit` (see [Documents](docs/guide/documents.md#archived-documents-withdeleted-on-updatemany)).

### `_id` never changes

MongoDB never changes an `_id`, so `update`, `updateMany` and `upsert` never
write one. A patch naming `_id` — as a field, through any operator (`$set`,
`$unset`, `$rename` either way…), under a path, even as `undefined` — is a
`TypeError` before anything is sent or any hook runs, naming the call and the
collection, never the value:

```ts
const { _id, ...patch } = body;
await users.update(id, patch);

await users.update(id, { _id: other });
// TypeError: update on "users": "_id" is immutable, and an update never writes it. Leave it out; a document that needs another _id is a new document
```

`updateMany` throws the same message with `updateMany on` in front, and
`upsert` its own — see [Upsert](#upsert).

**The types refuse it too, with one gap.** `{ _id: other }`, and `_id` in
every operator, `$set: { _id: undefined }` included, do not compile. A
top-level `_id: undefined` — `update(id, { _id: undefined, name })`, or the
idiom `update(id, { ...body, _id: undefined })` — **does** compile, because
`_id?: never` accepts `undefined` unless the consumer turns on
`exactOptionalPropertyTypes`; it is refused at run time only.

The driver's own `updateOne`, `findOneAndUpdate`, `replaceOne`, `bulkWrite`
and `raw` are not this package's calls: they check nothing, and the server
refuses a changed `_id` there with code 66, as it always did.

## Ids

Every document a repository gives back carries `id`: its `_id` as a string. It
is computed, never stored — the collection holds `_id` alone — and it is an
ordinary enumerable property, so `JSON.stringify` and a spread carry it and a
handler can return the document as it is.

Because it is not a stored field, nothing can be filtered or patched on it: the
server would match nothing, and TypeScript refuses it.

To go the other way, from a string that arrived over HTTP, the collection reads
it for you — see [Strings from outside](#strings-from-outside). These are for
when you want the refusal **explicit**, so that a malformed id is a 400 of its
own rather than the 404 an id that matches nothing gives:

```ts
import { toObjectId, tryObjectId, isValidObjectId, objectIdParam } from '@softistx/mongo';

await repo.getById(toObjectId(params.id));   // an ObjectId, or InvalidIdError
tryObjectId(params.id);                      // an ObjectId, or undefined
isValidObjectId(params.id);                  // a boolean
toObjectIds(query.ids);                      // for a `$in` filter

// Or as part of a schema, where the parameters are parsed:
const route = z.object({ id: objectIdParam() });
const { id } = route.parse(params);          // ObjectId
```

**Do not call `new ObjectId(value)` on input you did not produce.** Given
`null` or `undefined` the driver does not throw: it invents a fresh id, so a
parameter that never arrived becomes a perfectly valid id that matches nothing.
`toObjectId` throws `InvalidIdError`, which a handler can turn into a 400 or a
404.

## Upsert

`upsert(filter, values)` changes the live document that matches, or writes a
new one, in **one** round trip — there is no read to go stale between the
look-up and the write. Two requests racing on the same key give one document
and not two **when a unique index covers that key**; without one, MongoDB can
insert twice, so the index is part of the guarantee and not an optimisation.
The index is also what the loser of the race meets: its call rejects with
`ConflictError`, and nothing here retries it.

```ts
const user = await users.upsert(
	{ email: 'ada@example.com' },   // what identifies it
	{ name: 'Ada' },                // what to write, either way
);
```

**The filter seeds an insert.** MongoDB builds a new document out of the
filter's equality conditions, so the one above lands with its `email`. That
makes an upsert's filter unlike every other filter in this package — it is
**written**, not only matched — so it is held to what a write is held to, and
each of these is a `TypeError` naming the field:

| the filter | why it cannot stand |
| --- | --- |
| `{ rank: { $gt: 5 } }` | a condition seeds nothing; the new document would have no `rank` |
| `{ email: /ada/ }` | the same: measured, a regular expression seeds nothing |
| `{ $or: [{ tier: 'gold' }, …] }` | the server seeds from inside `$and` and `$or` too, and a choice cannot say what it would insert |
| `{ 'profile.name': 'Ada' }` | a seed is a whole field value, not a part of one |
| `{ nope: 1 }` | the schema has no such field, and the server would **store** it |
| `{ version: 0 }` | the collection keeps that stamp itself |
| `{}` | nothing to seed, and nothing to identify |

`_id` is allowed in the filter, and an upsert filtered by one inserts a
document with the id you chose. It is **required** there when the schema
fills `_id` with something that is not an `ObjectId`: the server generates
one before the pipeline runs, so an upsert cannot apply that default and asks
for the id rather than landing a document `create` would not have landed.

In the **values**, `_id` is refused — a `TypeError` before anything is sent,
and a compile error unless it is given as `undefined` — as it is in a patch:
the values are written on both halves, and an update never changes an `_id`:

```
upsert on "posts": "_id" is immutable, and an upsert never writes it. Name it in the filter, which is what an inserted document is seeded from
```

**Naming `_id` in the filter makes it part of the match.**
`upsert({ title: 'a', _id: chosen }, …)` matches a document with that title
**and** that id, so where 0.17's `upsert({ title: 'a' }, { _id: chosen, … })`
matched on the title alone, it now inserts a second document — or fails with
`ConflictError` on a unique index over `title`. An upsert keyed on a
business field that also picks the id of its insert has no exact equivalent:
choose `_id` from the key itself (`upsert({ _id: idFor(title) }, …)`, with `idFor` deriving an id of the collection's `_id` type), or
read first and `create` or `update`. The filter's `_id` also changes how
the matched half fills holes; see the [Traps](#traps).

Naming `_id` in the filter has one cost, in the Traps: it is what tells an
insert from an update, so an upsert that names it fills a matched document's
holes instead of leaving them.

**An insert lands what `create` would have landed**: the schema's defaults,
`createdAt`, `createdBy`, and version 0 — and under `validate: 'off'`, the
stamps alone, exactly as `create` lands them there. **An update does what
`update` does**: `updatedAt`, `updatedBy`, and the version raised by one.
`createdAt` and `createdBy` are never moved by an update, and an `updatedAt`
you write yourself is left alone.

**An upsert must always be able to insert.** Before the server is asked, the
filter's seeds plus the values plus the schema's defaults are parsed as a
whole document, so a missing required field is the `ZodError` `create` would
have raised, naming the same field — and not a server `ValidationError` on
the day the document happened not to be there. The cost is the other half of
that: a required field with no default has to be named on **every** upsert,
matching or not, because nothing here can know which half will run. A
collection where that reads badly wants `findFirst` and `update`.

The values are the document's own fields, each optional — **no operators**.
An upsert is sent as an aggregation pipeline, where `$set` and `$inc` have no
meaning, and two ways of writing the same thing that did not behave the same
would be worse than one.

Which half ran is told to the hooks, not to the caller: `upsert` gives back
the document either way, and `afterCreate` or `afterUpdate` runs according to
what the server actually did. The one hook that runs **before** is
`beforeUpsert`, because until the server has answered, nobody knows which of
the two it will be:

```ts
const users = getCollection(db, usersDefinition, {
	hooks: {
		beforeUpsert: ({ filter, values }) => ({
			filter: { ...filter, teamId },   // the rule holds here too
			values,
		}),
		afterCreate: (document) => audit('created', document),
		afterUpdate: (document) => audit('changed', document),
	},
});
```

It is scoped to the live documents, as every other write is. So a
soft-deleted document does not match, and an upsert on its key inserts a new
one — which a unique index will refuse with `ConflictError`. Restore it, or
hard-delete it, before writing over its key.

An expected version is refused: a document that may not exist has no version
to be at. For a conditional write on a document you know is there, use
`update`.

Every one of those refusals is a `TypeError`, raised before anything is sent.
The one thing an upsert can fail at that is **not** the caller's doing is a
server answering it with no document — which MongoDB does not do, since one
`findOneAndUpdate` with `upsert: true` matches, inserts or errors. That is a
`DataError` with `code: 'DATABASE'` and the collection on it, saying nothing
was stored and asking for a report, so a handler can tell a bug from a
mistake without reading messages.

## Strings from outside

A collection converts the strings that arrive from outside on its own, so a
handler parses no ids and no dates before a query. **Which** fields it converts
is read from the schema and never guessed at; **whether** a given string is one
is a shape it checks, and one it does not recognise is handed on untouched:

```ts
await repo.getById(params.id);                    // a 24-hex string is enough
await repo.update(params.id, { title: 'a' });     // so is an id to patch on
await repo.findMany({ filter: { authorId: query.author } });
await repo.findMany({ filter: { createdAt: { $gte: '2026-01-01' } } });
await repo.create({ authorId: body.authorId });   // stored as an ObjectId
await repo.update(id, { $set: { authorId: body.authorId } });
```

The types say the same thing the runtime does: an `ObjectId` field takes
`ObjectId | string`, a `Date` field takes `Date | string`, and every other
field is typed exactly as the schema declares it. `filter: { authorId: 42 }`
is still a compile error, and so is `{ $gte: 1 }` on a date.

| where | from | to |
| --- | --- | --- |
| a field whose schema says `bsonType: 'objectId'` — `objectId()`, `id()`, or your own `.meta()` | a 24-hex string | `ObjectId` |
| a field the schema declares with `z.date()` | `YYYY-MM-DD`, or that with a time **and a zone** | `Date` |
| `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$all`, `$each`, and `$not` over any of them | each value, each element | the same |
| `$and`, `$or`, `$nor`, a nested path (`author.id`) and the `$elemMatch` that names the same thing | | the same |
| the id argument of `findById`, `getById`, `update`, `delete`, `hardDelete`, `restore` | | the same |
| a patch of fields, a patch in operators (`$set`, `$push`, `$min`…), and `onChange`'s filter | | the same |

`optional()`, `nullable()`, `default()` and an array of either are unwrapped to
find the field's kind, so `z.array(objectId()).optional()` converts too.

It is deliberately conservative, because a wrong guess is a query that silently
matches nothing. An id is 24 hexadecimal characters and nothing else. A date is
`2026-01-01`, or `2026-01-01T12:30:00Z` with a zone on it, and nothing else —
`new Date` would read `'5'` as the first of May 2001 in the server's own zone,
`'2026'` as a new year, `'2026-02-31'` as the third of March and
`'2026-01-01T00:00'` as a different instant on every machine. A **number** is
never a date either: `1` would otherwise be 1970. And a field the schema does
not describe is passed on exactly as it came, which leaves `$exists`, `$type`,
`$size`, `$mod`, `$regex` and anything only the driver knows about alone.

**Nothing throws.** A string the collection cannot read is handed on as it is,
so the schema refuses it on a write with its own message, and a read matches
nothing — `getById('nope')` is a `NotFoundError`, not an `InvalidIdError`. A
handler that wants to tell a malformed id from a missing document apart, and
answer 400 rather than 404, still calls `toObjectId` or `objectIdParam` itself.

Three surfaces convert nothing, on purpose: `raw` and the driver's own methods,
which this package does not touch; `collection.as(actor)`, whose actor is
stamped as given — check it with `tryObjectId` where it arrives; and an
aggregation pipeline you write yourself.

`coerce: false` turns it off for one collection, and a string is then sent to
the server as a string, as it was before. The types stay as wide, so with it
off it is on you to pass what the field holds:

```ts
const repo = getCollection(db, users, { coerce: false });
```

## Hooks

Hooks run around this package's writes, typed by the collection's schema:

```ts
const collection = getCollection(db, users, {
	hooks: {
		beforeCreate: ({ values }) => ({
			values: { ...values, email: values.email.toLowerCase() },
		}),
		afterDelete: async (user, { hard, actor, session, collection }) => {
			await collection.db
				.collection('audit')
				.insertOne({ user: user._id, hard, actor }, { session });
		},
	},
});
```

| hooks | around | `before` gets and may return | `after` gets |
| --- | --- | --- | --- |
| `beforeCreate`, `afterCreate` | `create`, each document of `createMany`, and an `upsert` that inserted | `{ values }` | the document |
| `beforeUpdate`, `afterUpdate` | `update`, and an `upsert` that matched; a silent `update` runs `beforeUpdate` only | `{ id, patch }` | the document |
| `beforeUpdateMany`, `afterUpdateMany` | `updateMany`; a silent one runs `beforeUpdateMany` only; `withDeleted: true` follows `audit` too | `{ filter, patch }` | the count |
| `beforeDelete`, `afterDelete` | `delete`, `hardDelete` | `{ id }` | the document |
| `beforeDeleteMany`, `afterDeleteMany` | `deleteMany`, `hardDeleteMany` | `{ filter }` | the count |
| `beforeRestore`, `afterRestore` | `restore`, on a collection that soft deletes | `{ id }` | the document |
| `beforeUpsert` | `upsert` | `{ filter, values }` | — |

- A `before` hook that returns a value of the same shape **replaces** what is
  written — a filled field, a narrower filter. Returning nothing keeps it.
  Throwing stops the write.
- An `after` hook gets the result, with the arguments beside the context. The
  write has happened: throwing rejects the call and undoes nothing, unless the
  write ran in a transaction.
- After an **upsert** those arguments are rebuilt, because the write that ran
  was neither a `create` nor an `update`: `afterCreate` gets `values` read
  back off the stored document, less the stamps the collection keeps, and
  `afterUpdate` gets `{ id, patch }` where the patch is what the upsert was
  given. Neither is given the filter. A hook that must tell them apart reads
  `context.operation`, which is `'upsert'`.
- Every hook gets `operation`, `collection` — the one the write runs on,
  session and actor included — `session` and `actor`. The delete hooks also
  get `hard`, which is `true` for a hard delete and for a `delete` on a
  collection that does not soft delete.
- `upsert` has one `before` hook and no `after` of its own: until the server
  answers, which half will run is not known. Afterwards `afterCreate` or
  `afterUpdate` runs according to what the server actually did, and gets
  `operation: 'upsert'` in its context.
- `hooks` takes an array too: each set runs in order, and every `before` sees
  what the previous one returned. A set typed as `CollectionHooks<typeof users>`
  can be written once and shared.
- `withSession` and `as` keep the hooks. Reads, and the driver's own methods,
  run none.

## Change streams

`onChange` listens to a collection's changes, typed by its schema, in this
package's words: a soft delete is a `delete`, not an update that set a date.

```ts
const subscription = users.onChange(
	async (change) => {
		switch (change.type) {
			case 'create':  await welcome(change.document.email); break;
			case 'update':  await reindex(change.document);       break;
			case 'delete':  await forget(change.id, change.hard);  break;
			case 'restore': await reindex(change.document);       break;
		}
	},
	{ events: ['create', 'delete'], filter: { age: { $gte: 18 } } },
);
await subscription.ready;          // a change made from here on is heard;
                                   // rejects if it failed before opening
// …
await subscription.close();        // or `await using subscription = …`
```

| change | carries |
| --- | --- |
| `create` | `document` |
| `update` | `document` (`undefined` if deleted since), `before`, `fields: { set, removed }` — `undefined` for a replacement |
| `delete` | `hard`, `document` after a soft delete, `before` |
| `restore` | `document`, `before` — only on a collection that soft deletes |

Every change also has `id`, `at` and `resumeToken`.

- **One change at a time.** The next is handed over once the handler's
  promise settles, so the order is the server's.
- **The document is the one after the change** when the collection keeps
  post-images (`options: { changeStreamPreAndPostImages: { enabled: true } }`),
  and the document **as it is now** otherwise — a later write may already be
  in it. `before` is there only with pre-images.
- **`filter`** is a filter on the documents, matched against the one after the
  change. It takes field conditions, `$and`, `$or` and `$nor`; any other
  top-level operator is refused, since it would read the event rather than the
  document.
- **Updates to soft-deleted documents** are left out, like every read, unless
  `withDeleted: true`. The soft delete and the restore always come through.
- **A delete or a restore is a change of the soft-delete stamp.** With
  pre-images, the stamp before and after is compared: stamping a deleted
  document again is an update. Without them the event alone decides — see the
  pitfalls.
- **It keeps going.** The driver resumes on its own after a dropped
  connection. When it gives up, the stream is reopened from the last token it
  held — nothing is missed while the process is up — up to `retries` times in
  a row (default 5, with a pause that doubles from 100 ms to 10 s). A history
  the server no longer has, or a user who may not read, is not retried.
- **Errors.** A handler that throws, or a stream that fails for good, goes to
  `onError`; the stream goes on after a handler's error. Without `onError`,
  the first error closes the subscription and rejects `closed`.
- **A restarted process starts from now.** Keep a change's `resumeToken`,
  or the subscription's `position`, somewhere durable and pass it back as
  `startAfter` to pick up where it was.
  It is typed `ResumeToken`, so an id is not taken for one; a token read back
  from storage is `saved as ResumeToken`. A token the server refuses fails
  at once rather than being retried.
- **`position` moves while the collection is quiet**, and `resumeToken` does
  not. `resumeToken` is the last change handled; `position` is that, or, after
  a read that brought nothing, the point the server gave — every change up to
  it has been handled either way. A worker that keeps its place recording
  `position` is not sent back to the start of a long silence by a history the
  server has since dropped.
- A dropped or renamed collection ends the subscription: `closed` resolves
  with `'invalidated'`.

## Pagination

```ts
const page = await repo.paginate({ filter: { name: null }, page: 2, pageSize: 20 });
// { items, total, page, pageSize, pageCount }

let after: string | null = null;
do {
	const page = await repo.paginateByCursor({ after, limit: 100, orderBy: 'createdAt', direction: 'desc' });
	send(page.items);
	after = page.nextCursor;
} while (after);

// orderBy takes a dotted path into a nested object, typed against the document
await repo.paginateByCursor({ orderBy: 'quantity.baseQuantity', direction: 'asc' });

// collation: sort and compare case-insensitively (findMany, findFirst and paginate take it too);
// back it with an index declared with the same collation
await repo.paginateByCursor({ orderBy: 'name', collation: { locale: 'en', strength: 2 }, after });
```

The cursor is a keyset on the field and `_id`, which breaks its ties: no
document is repeated or skipped while the collection is written to, where
`skip` would do both. It is opaque and URL-safe, and it survives `ObjectId`,
`Date` and `bigint` values. It is encoded, not signed.

`scope` binds a cursor to one list: a cursor written with another scope, or
without one, is refused, so a filtered list's cursor does not open another's.
Only a hash of the scope enters the cursor.

```ts
await repo.paginateByCursor({ filter: { tenantId }, scope: `tenant:${tenantId}`, after });
// InvalidCursorError: Invalid cursor in paginateByCursor on "users": it was written for another scope
```

A collection can hold the scope as a default, `cursorScope` (in `getCollection`'s options, or `options` / `optionsFor` of `defineMongo`); a call's own `scope` outranks it. See [Pagination](docs/guide/pagination.md#binding-a-cursor-to-a-list).

**Both refusals name the call and the collection**, because every paginated
call takes the same options and a log line holding one sentence said nothing
about which listing produced it:

```ts
await repo.paginate({ page: 0 });
// RangeError: paginate on "users": page must be an integer of at least 1, not 0
await repo.paginateByCursor({ after: 'garbage' });
// InvalidCursorError: Invalid cursor in paginateByCursor on "users": it cannot be decoded
```

`Invalid cursor` still leads the sentence, which is the part to search for.
The endings are in
[docs/guide/pagination.md](docs/guide/pagination.md#what-a-refused-cursor-says).

## Transactions

```ts
import { withTransaction } from '@softistx/mongo';

await withTransaction(client, async (session) => {
	const team = await teams.withSession(session).create({ name: 'Core' });
	await users.withSession(session).update(userId, { teamId: team._id });
});
```

**Every operation has to be given the session.** MongoDB has no ambient
session: a write that was not given one runs outside the transaction and is not
rolled back with it. `collection.withSession(session)` is how a collection
takes it, and it returns a new collection rather than changing the one you
have.

`withSession` binds **this package's** methods and the driver's `aggregate`,
which runs in the session unless the call gives its own. Every other driver
method on the same object — `bulkWrite`, `countDocuments` — takes its session
the driver's way, in its options: `collection.countDocuments({}, { session })`.

Given a session that is already in a transaction, `withTransaction` joins it.
MongoDB has no savepoints, so an inner failure takes the whole transaction
down, and options, `retryTransient` included, are refused when joining, like
the other options.

The driver reruns the callback on a transient error for up to 120 seconds. For
a loser that should fail fast and run its own bounded retry, pass
`{ retryTransient: false }` (also on `mongo.transaction(fn, options)`): the
callback runs once, and the first transient error comes back as a `DataError`
whose `hasErrorLabel('TransientTransactionError')` is true. One caveat: an unknown commit result is still retried on the commit alone, up to 120 s, as the driver does; the callback never reruns. A client with many
sites sets it once, as `defineMongo({ …, transactions: { retryTransient: false } })`:
the call's own value outranks it, and a joined call inherits the outer
transaction's. See
[Failing fast](docs/guide/transactions.md#failing-fast-retrytransient-false) and
[A default for the whole client](docs/guide/transactions.md#a-default-for-the-whole-client).

## Optimistic locking

With `optimisticLock`, every update raises the version field — an `upsert`
too, which starts an inserted document at 0 and raises a matched one by one.
Give the version you read in the patch, under the version field's own name,
and the update only applies while the document is still at it:

```ts
const user = await repo.getById(id);
try {
	await repo.update(id, { name: 'Ada', version: user.version });
} catch (error) {
	if (error instanceof OptimisticLockError) {
		// error.expectedVersion, error.actualVersion: someone else wrote first
	}
}
```

It must be a whole number, and it needs the lock: a collection opened with
`optimisticLock: false` refuses it rather than ignore it — at runtime only, as
the types do not see that option. `updateMany` takes
none — one version cannot stand for many documents.

The lock does not see a [silent update](#silent-updates), which raises no
version: two silent writes at the same version both succeed, and a normal
update at the version read before them still does. Do not read-modify-write
the same field through both.

## Errors

Every method turns a MongoDB error into one of this package's, so an
application never reads a numeric code:

| error | `code` | when |
| --- | --- | --- |
| `NotFoundError` | `NOT_FOUND` | a method by `_id` matched nothing |
| `ConflictError` | `CONFLICT` | a unique index refused the write (`E11000`); `put({ id })` named a file the bucket already has; or `putOnce` found the id its bytes decide held by a write that never finished, claimed and let go twice under it, blocked by a chunk an interrupted write left where this file's own would go, or holding a file whose digest is not the one asked for |
| `ValidationError` | `VALIDATION` | the collection's validator refused it (121) |
| `OptimisticLockError` | `OPTIMISTIC_LOCK` | the version in the patch no longer matches |
| `InvalidCursorError` | `INVALID_CURSOR` | a cursor this package did not write, or one written for another ordering or scope. The message names the call and the collection |
| `InvalidIdError` | `INVALID_ID` | a value that is no `ObjectId`, nor the string of one — raised by `toObjectId`, `toObjectIds` and `objectIdParam`, and by `put({ id })`, where the id is the caller's own. Reading a string never throws: a malformed id on `findById`, `get`, `serve` or any other read matches nothing |
| `CorruptFileError` | `CORRUPT_FILE` | a stored file is missing a chunk, or one of them is short, or one holds something that is not bytes — raised while its bytes are read, not when it is found, and naming the chunk, the file and the bucket |
| `MigrationError` | `MIGRATION` | a migration failed, or the list does not match the records — from `@softistx/mongo/migrations` |
| `MigrationLockedError` | `MIGRATION_LOCKED` | another run holds the migration lock, or this one lost it — from `@softistx/mongo/migrations` |
| `ConnectionError` | `CONNECTION` | `closeMongo()` closed every client while this `connectMongo` was still connecting. It carries no URI: a connection string holds the password |
| `SearchUnavailableError` | `SEARCH_UNAVAILABLE` | a `$search` / `$vectorSearch` stage or a search-index command reached a server with no mongot (`serverCode` 31082); `sync` throws it only with `requireSearch: true`, and otherwise reports `searchIndexes.unavailable` |
| `WriteStageError` | `WRITE_STAGE` | `aggregateRead` was given a `$out` or `$merge` at any depth, or a stage it cannot read (a `Map`, `toBSON`); a deliberate exception to the bare `TypeError` of a refused argument, since a pipeline can come from a request |
| `UriConflictError` | `URI_CONFLICT` | `connectMongo` for a URI already connected with other options (`TypeError` before 0.30.0). A mistake in the code, not a race: pass the same options everywhere. It carries no URI |
| `DataError` | `DATABASE` | any other server error, with its `serverCode` (match on that: `serverCodeName` is `undefined` on a write error, see [the errors guide](docs/guide/errors.md#what-they-carry)) — and the one answer MongoDB should never give: an `upsert` answered with no document, which says so and asks for a report |

The wiring's refusals are not among these: they are a `WiringError`, a
`TypeError` with a `code`, described under [Wiring](#wiring).

`ConflictError` carries `index`, `keys` and, when the server gives them,
`values`. `ValidationError` carries `issues`, MongoDB's `errInfo` flattened
into `{ path, reason, specifiedAs, consideredValue }`. Anything that is not a
server error reaches you untouched. Every `DataError` carries the driver's
`errorLabels` and a `hasErrorLabel(label)`, for a retry loop of your own
(`error.hasErrorLabel('TransientTransactionError')`); inside a transaction the
driver already retries those for you.

## Connecting

```ts
import { closeMongo, connectMongo, getCollection } from '@softistx/mongo';

const mongo = await connectMongo('mongodb://db.internal:27017/app', { appName: 'api' });
const users = getCollection(mongo.db, usersDefinition);

app.get('/health', async () => {
	const result = await mongo.ping({ timeoutMS: 500 });   // never throws
	if (!result.ok) log.warn(result.error);   // the error names the hosts: keep it in
	return { ok: result.ok };
});

process.on('SIGTERM', () => closeMongo());   // yours to wire
```

- **One client per URI.** Every `connectMongo` with the same URI shares a
  `MongoClient`, connected once even when the calls race. Each call gets its
  own connection; the client closes when the last one is closed, so a module
  that closes its own does not cut the others off. `await using` closes it
  too.
- **Same options everywhere.** A second call with other options for a
  connected URI is refused with a `UriConflictError` (`URI_CONFLICT`); the message does not repeat the URI, which may hold a
  password. Options are compared by value — a `serverApi` built again at each
  call is the same — except functions and class instances, which must be the
  same object. What the first call passed is kept: changing its object
  afterwards changes nothing.
- **A failed connect is forgotten**, so calling again tries again.
- `closeMongo()` closes every client, whoever still holds one — the end of a
  process or of a test file. Nothing listens to signals for you.
- A `MongoClient` you open yourself works everywhere too: `connectMongo` is a
  convenience, not a requirement.

## Migrations

`sync` brings the validator and the indexes in line; a migration is for what it
never does — rewriting documents. They are a list, in code, applied in order
and recorded:

```ts
import { defineMigration, migrate, migrationStatus, rollback } from '@softistx/mongo/migrations';

export const migrations = [
	defineMigration({
		id: '2026-09-17-posts-by-slug',
		transaction: false,   // an index build cannot run in a transaction
		async up({ db }) {
			await db.collection('posts').createIndex({ slug: 1 }, { name: 'posts_slug' });
		},
		async down({ db }) {
			await db.collection('posts').dropIndex('posts_slug');
		},
	}),
	defineMigration({
		id: '2026-09-18-backfill-slug',
		async up({ db, session }) {
			await db
				.collection('posts')
				.updateMany({ slug: null }, [{ $set: { slug: '$title', slugBackfilled: true } }], { session });
		},
		async down({ db, session }) {
			await db
				.collection('posts')
				.updateMany({ slugBackfilled: true }, { $unset: { slug: '', slugBackfilled: '' } }, { session });
		},
	}),
];

await migrate(db, migrations);                    // { applied: [{ id, durationMs }, …], pending: [] }
await migrate(db, migrations, { dryRun: true });  // { applied: [], pending: ['…'] }
await rollback(db, migrations);                   // undoes 2026-09-18-backfill-slug
await rollback(db, migrations, { to: '2026-09-17-posts-by-slug', dryRun: true });
// { reverted: [], pending: ['2026-09-18-backfill-slug'] }
await migrationStatus(db, migrations);            // [{ id, state: 'applied' | 'pending' | 'missing', appliedAt }]
```

- **The id is permanent.** It is what the migration is recorded under:
  renaming one makes it a new migration. It takes letters, digits, `_`, `-`,
  `.` and `:`; anything else throws when `defineMigration` runs, which is
  usually when the list is imported. The order is the list's, not the ids'.
- **Each migration runs in a transaction**, with its record: it is applied and
  recorded, or neither. That needs a replica set, as every transaction does.
  `session` is that transaction's, and every operation has to be given it.
  `transaction: false` is for what a transaction cannot hold — an index build,
  `collMod`, a dropped collection — and such a migration that fails half-way
  stays half-done; it is not recorded.
- **The list only grows at its end.** `migrate` and `rollback` refuse, before
  running anything, a list that lost an applied migration or has a pending one
  before an applied one. `migrationStatus` reports those two as `missing` and
  `pending` instead. All three refuse a list that names an id twice.
- **`to`** applies up to and including a migration; for `rollback`, it undoes
  everything after it, the last first. Without it, `rollback` undoes the last
  applied migration alone. Either way, a rollback that would reach a migration
  with no `down` is refused as a whole, before anything is undone.
- **A dry run** reports what would run, and neither takes the lock nor creates
  the records' collection.
- **Two runs never migrate at once.** A run holds a lock, a document in
  `<collection>_lock`, renewed every third of `lockTtlMs` while it works and
  timed by the server's clock, so hosts whose clocks disagree still agree. A
  second run fails with `MigrationLockedError`, whose `holder` and `expiresAt`
  say who holds it and until when. A crashed run blocks the next one for
  `lockTtlMs` at most — default 60 000, at least 1000. A run whose lock was
  taken over or removed throws `MigrationLockedError` ("lost its migration
  lock") before its next migration.
- **A failure is a `MigrationError`**: `migration` names it, `cause` holds
  the original error, and the ones before it stay applied.
- The records are in `nxgt_migrations`, one document per migration
  (`{ _id: id, appliedAt, durationMs }`). Another name goes to all three
  calls, the same each time:

```ts
const options = { collection: 'schema_history', lockTtlMs: 5 * 60_000 };
await migrate(db, migrations, options);
await migrationStatus(db, migrations, options);
```

## Files

`@softistx/mongo/gridfs` stores files in MongoDB itself, with the shape the rest
of this package has: a bucket is described once, its metadata is a schema, and
what you get back is typed.

```ts
import { defineBucket, getFiles } from '@softistx/mongo/gridfs';
import { objectId } from '@softistx/mongo';

export const avatars = defineBucket({
	name: 'avatars',
	metadata: z.object({ userId: objectId(), width: z.int().optional() }),
});

const files = getFiles(db, avatars);

const saved = await files.put(Bun.file('ada.png'), {
	metadata: { userId: '68ca1f0f2b1c4d5e6f7a8b90' },   // read as an ObjectId
});
saved.id;        // '6aae…', 24 hex characters
saved.type;      // 'image/png', from the file itself
saved.size;      // in bytes
saved.sha256;    // the digest of the bytes
```

| option of `defineBucket` | what it does |
| --- | --- |
| `name` | the bucket's name, which is `<name>.files` and `<name>.chunks`. Non-empty, no `.` and no `$`, each a `TypeError` where the bucket is defined |
| `metadata` | a Zod object describing this bucket's metadata. It may not declare `contentType` or `sha256`, which are the package's own |
| `chunkSize` | the bytes per chunk. 255 KiB by default, as GridFS has it; a whole number of at least 1 |

**A write takes what Bun gives it.** `Bun.file(path)`, a `Blob`, a `File`, a
`Response`, a `ReadableStream`, an `ArrayBuffer`, a typed array, a string, or
anything async-iterable over bytes. The content type and the filename come
from the source when it knows them — `Bun.file('a/b/ada.png')` gives
`image/png` and `ada.png`, never the path — and the `type` and `filename`
options override both.

**A read has read nothing.** `get` answers a handle built from the one
`files` document it cost: the size, the type, the digest and the metadata are
there before a single byte is fetched.

```ts
const file = await files.get(id);        // NotFoundError if it is not there
file.id;         // 24 hex characters; `file._id` is the ObjectId
file.filename;
file.size;       // `file.length` is the same number, GridFS's own name for it
file.type;       // undefined when the source carried none
file.sha256;     // undefined on a bucket bound with `hash: false`
file.uploadDate;
file.chunkSize;  // the bytes per chunk this file was written with
file.metadata;   // typed by the bucket's schema
file.stored;     // the `files` document itself, for whatever this does not cover

await file.text();
await file.bytes({ start: 0, end: 1024 });   // end exclusive, as everywhere here
await file.json();
file.stream();                               // a web ReadableStream
await file.blob();                           // carrying the stored type
file.response({ download: true });           // a whole HTTP answer
```

An id that could not name a file — anything that is not 24 hex characters —
finds nothing rather than throwing, exactly as it does on a collection. `find`
answers `undefined`, `exists` answers `false`, and `get`, `delete` and
`rename` raise `NotFoundError`. A junk path parameter is a `404`, never a
`500`.

**Serving one is a line.** `serve` answers the whole file, the range the
request asked for, `304` when the caller already has the bytes, `416` when
the range cannot be met, and `404` when there is no such file:

```ts
app.get('/files/:id', (c) => files.serve(c.req.raw, c.req.param('id')));
app.get('/files/:id/download', async (c) =>
	(await files.get(c.req.param('id'))).response({ download: true }),
);
// The third argument is a `ResponseInit`: `headers`, `download` and `status`.
app.get('/avatars/:id', (c) =>
	files.serve(c.req.raw, c.req.param('id'), {
		headers: { 'cache-control': 'public, max-age=31536000, immutable' },
	}),
);
```

Headers your own `init` carries ride on **every** answer, the `304`, the `416`
and the `404` included — a `Cache-Control` is most wanted on exactly the ones
with no body. The rest belong to the answers that carry bytes: a `200` or a
`206` sets `Content-Length`, `Accept-Ranges` and `Last-Modified`, plus
`Content-Type` when the file carries one, an `ETag` when the bucket hashes,
and `Content-Disposition` — the filename given both plainly and as UTF-8 —
when you pass `download`. A `304` carries the `ETag`, a `416` a
`Content-Range`, both of them `Accept-Ranges`, and a `404` nothing of its own.
`init.status` is honoured on the answers that carry bytes; the other three
have a status of their own.

A `206` reads only the chunks the range spans, and a range naming bytes the
file does not have is a `416`, from `response` as much as from `serve`. The
conditional request is `If-None-Match` only: `If-Modified-Since` is not read,
and a bucket bound `hash: false` stores no digest, so it has no `ETag` and can
never answer `304`.

**The same bytes are stored once**, and they decide where:

```ts
const { file, stored } = await files.putOnce(Bun.file('ada.png'));
stored;            // false when the bucket already had these very bytes
String(file._id);  // when this call stored it: twelve bytes of its sha256
```

A `Blob` — `Bun.file` included — can be streamed twice, so its digest is
taken first and nothing is uploaded when the bucket already has those bytes.
Anything else is read once by definition, so it is written and then compared.
A copy that `put` wrote is found and given back too — under **its** id, not
the one the digest decides. `putOnce` takes no `id` of its own: passing one
does not compile, and an options bag that never met the types is a
`TypeError`.

Neither of those checks is what makes two callers storing the same bytes **at
the same time** safe: a check cannot see a file whose `files` document has not
been written yet. What settles it is that the bytes decide the id, so the two
copies collide **on the server** — on the unique `{ files_id, n }` index, and
then on `_id`, which is unique in every collection there is. The caller that
loses the collision has written nothing that survives, removes only the chunks
it wrote itself and is given the copy that won — **`putOnce` never deletes a
file that is stored**, its own included. A rule each caller works out on its
own cannot do this: before this release the winner was the copy first in
`(uploadDate, _id)`, a key that says nothing about the order the documents
become visible, so the call that finished last could be the one every other
call was waiting to see, and two copies survived under two different ids.

What follows from that:

- **The date in one of these ids is not a date.** An `ObjectId` normally
  opens with a timestamp; here those bytes are digest. `uploadDate` is the
  date.
- **`putOnce` creates the bucket's indexes** once per process if they are not
  there, whatever `autoSync` says, because the unique `{ files_id, n }` index
  is half of the election. It is GridFS's own required index, and it is
  created outside the bucket's session — so `putOnce` may be a bucket's first
  call inside a transaction, where `syncIndexes` may not, and the indexes
  survive a rollback the write does not.
- **The caller that loses waits** for the winner's `files` document, which is
  one round trip away: the call that took the id has already written every
  byte. The wait is bounded at ten seconds, and what it runs out on is a
  write that claimed the id and never finished — `ConflictError`, naming the
  id, saying its chunks are still there and its file is not. If that claim is
  let go instead, the waiting call asks once more whether those bytes have
  turned up in the meantime — a plain `put` takes no part in the election —
  and then **takes the id over** rather than waiting the rest out: it is
  holding every byte the id needs. It takes over once; an id claimed and let
  go again under it is a `ConflictError` saying so, and the answer is to
  retry.
- **A chunk left under that id where this file's own would go is a refusal**,
  not a file stored short. A write killed between its first chunk and the
  rest leaves chunk 0 free and a later one taken; the next call finds that
  when it moves its own chunks over, removes what it wrote and raises
  `ConflictError` rather than store a file that reads short for ever. One
  sitting **past** this file's last chunk collides with nothing, so it is
  left where it is and goes when the file is deleted.
- **A file already stored under that id whose digest is not the one asked
  for** is a `ConflictError` too, rather than bytes that are not yours. Two
  digests sharing their first twelve bytes is not something anyone has
  produced; this is what it would look like.
- **Inside a transaction, a collision is the transaction's to lose.**
  Measured: the duplicate key aborts it on the server, so what comes back is
  the driver's abort and not this package's `ConflictError`. There is nothing
  to wait for in one either — another transaction's document is not in this
  one's snapshot. The abort is labelled transient, so the driver **runs the
  callback again until its window closes** (120 seconds by default) and the
  collision, being deterministic, happens every time. The caller then gets a
  `DataError` with the driver's error, the abort, on its `cause` (the driver's
  timeout error when the client was given a `timeoutMS`, below mongodb 7.8,
  which ignores it). Resolve the
  collision, such as by removing the stray chunks, rather than waiting it out,
  or pass `retryTransient: false` to the transaction (or set it as the client
  default in `defineMongo`'s `transactions`) to have it fail at once.
- **Files stored by an earlier release keep their own ids.** They are still
  found by digest and given back, so nothing needs moving.

**Listing is the package's own cursor pagination**, ordered on `uploadDate`
and `_id` together so that two files uploaded in the same millisecond cannot
hide each other:

```ts
const page = await files.paginate({
	filter: { 'metadata.userId': userId },   // strings read as ids here too
	order: 'oldest',   // 'newest' by default
	limit: 20,         // 20 by default; below 1 is a RangeError
	after: cursor,     // page.nextCursor from the page before
});
page.items;        // FileHandle[]
page.nextCursor;   // null on the last page
```

A cursor written for one order is refused by the other. Both refusals name
this call and this bucket — `paginate on "avatars": limit must be an
integer of at least 1, not 0` — because a collection's page and a bucket's
listing take the same option names.

**It runs in a transaction.** `files.withSession(session)` scopes every read
and every write, `put` included — which the driver's own `GridFSBucket`
cannot do, because nothing in its API takes a session. That is why this
package writes the chunks itself.

```ts
await withTransaction(client, async (session) => {
	const file = await files.withSession(session).put(body);
	await users.withSession(session).update(userId, { avatarId: file._id });
});
```

The rest: `find` (or `undefined`), `exists`, `delete`, `rename`, and `drop`,
which removes both of the bucket's collections — a bucket that was never
written to is not an error, anything the server refuses is.

**Create the indexes.** Only `putOnce` does it for you, and only because its
election depends on one of them:

```ts
await files.syncIndexes();   // at start-up — or, before the first call:
const avatarFiles = getFiles(db, avatars, { autoSync: true });
```

This is not an optimisation. MongoDB's own driver builds two of these on its
first upload, but this package does not upload through it — `GridFSBucket`
takes no session — so until `syncIndexes` has run, **every read scans the
whole chunks collection**, and what it examines grows with the size of the
bucket rather than of the file. It creates four: the pagination order, the
digest `putOnce` looks up by, GridFS's own `filename_1_uploadDate_1`, and the
unique `{ files_id, n }` that stops two writers landing two chunk 3s under one
file — the one `putOnce` will not do without, and creates for itself. It runs
in the bucket's session like everything else, which means mongod refuses it
inside a transaction — so call it at start-up, or use `autoSync`, which drops
the session for exactly that reason, as `putOnce` does.

**An unindexed bucket says so on its first read**, since nothing else does:
the read works, it is only slow, and a bucket that was never synced looks
like one that was until it holds enough files to hurt. One
`process.emitWarning` per bucket per process, with
`code: 'NxgtGridFSMissingIndex'`, naming the bucket and its chunks
collection. It never throws and never delays the read, and a bucket bound
`autoSync` never emits it. To route it into a logger:

```ts
process.on('warning', (warning) => {
	if ((warning as { code?: string }).code === 'NxgtGridFSMissingIndex') {
		log.warn({ warning: warning.message });
	}
});
```

Measured on bun 1.4.2: the listener receives it **and** Bun prints it as
well.

| option of `put` | what it does |
| --- | --- |
| `filename` | the name to store. Defaults to the source's own, else `''` |
| `type` | the content type. Defaults to the one the source carries |
| `metadata` | this file's metadata, as the bucket's schema describes it |
| `id` | the `_id` to give it. `ConflictError` when the bucket already has that file. `putOnce` takes none: the bytes decide, so passing one does not compile and is a `TypeError` at run time |
| `chunkSize` | overrides the bucket's chunk size for this file alone |

| option of `getFiles` | what it does |
| --- | --- |
| `validate` | `'parse'` checks the metadata against the schema, `'off'` sends it as given |
| `coerce` | reads the strings that arrive from outside as ids and dates. Default on |
| `hash` | hashes every upload and stores the digest. Default on. With it off there is no `ETag`, so no `304`, and `putOnce` is a `TypeError`: there is nothing to compare |
| `autoSync` | creates the bucket's indexes before the first call that needs them. Default off |
| `session` | the session every call runs in — `withSession` is the same thing, later |

`@softistx/mongo/gridfs` re-exports the errors it raises — `NotFoundError`,
`ConflictError`, `ValidationError`, `CorruptFileError`, `InvalidIdError`,
`InvalidCursorError` — so catching one does not mean importing the root
package beside it. They are the very same classes.

## Aggregation

Three helpers for what comes up most, typed by the schema, soft-deleted
documents left out as every read does (`withDeleted: true` to keep them).
Any other read-only pipeline is `aggregateRead`; `.aggregate()` is the
driver's own, on the collection too.

```ts
await members.distinct('level');                       // ['junior', 'senior']
await members.distinct('tags', { teamId });            // an array field gives its elements

await orders.groupBy('status', {
	filter: { createdAt: { $gte: monthStart } },
	measures: { total: { sum: 'amount' }, average: { avg: 'amount' }, last: { max: 'createdAt' } },
});
// [{ key: 'paid', count: 12, total: 4310, average: 359.2, last: Date }, …]

const withRelations = await members.populate(await members.findMany(), {
	team: { from: teams, by: 'teamId' },          // a team, or null
	mentors: { from: members, by: 'mentorIds' },  // a list field gives a list, in its order
	mentees: { from: members, on: 'mentorIds' },  // the members that point to this one
});
```

- **`groupBy`** gives each group's `key`, `count` and the measures: `sum` and
  `avg` take numeric fields, `min` and `max` any field. The largest groups
  come first, ties by key; `sort: 'key'` orders by key, and `limit` keeps the
  first ones. Documents without the field are one group, keyed `null`. A
  group whose field is missing everywhere sums to `0` and averages to `null`.
- **`aggregateRead(pipeline, options?)`** runs a pipeline that only reads: a
  `$match` on the live documents goes first (unless `withDeleted: true`),
  `$out` and `$merge` are refused at any depth — in `$facet`, `$lookup` and
  `$unionWith` sub-pipelines too — with a `WriteStageError`
  (`code: 'WRITE_STAGE'`), and it runs in the collection's session. The
  result type is the generic you give: `aggregateRead<{ _id: Date; n: number }>(…)`.
  The guarantee is no writes and the soft-delete filter on **this collection's
  root documents**: `$lookup` and `$unionWith` read any collection, this one
  included, unfiltered, and there is no tenant scope, so a pipeline from a
  client still needs your own allow-list of stages and `from`/`coll` names.
  The refusal is a run-time check, not a type. Options are `withDeleted`,
  `allowDiskUse`, `maxTimeMS`, `collation`, `hint` and `comment`; any other
  is a `TypeError`.
- **`populate`** takes documents you already have — from `findMany`,
  `paginate`, anywhere — and sends **one query per relation**, however many
  documents there are. `by` follows a field of these documents — a list
  field gives a list, `[]` when it is missing, and any other field a document
  or `null`; `on` gathers
  the documents of `from` whose field points back. The related collection
  reads as it always does: its session (pass `withSession(session)` for a
  transaction), its soft delete, and `withDeleted` on the relation. It
  returns copies and leaves your documents alone. Ids are matched by value,
  whatever their type: an `ObjectId`, a date, an embedded document.
- **`distinct`** answers in the server's order, and never `undefined`. It
  takes no collation or hint; `raw.distinct` does.
- A bad measure, `sort` or `limit` rejects with a `TypeError`, as every
  method here rejects rather than throws.
  `$search`, `$vectorSearch`, `$scoreFusion` and `$rankFusion` may open the
  pipeline (the soft-delete `$match` then follows them), their `input.pipelines`
  are checked for write stages, and `withScore('searchScore')` / `Scored<Doc>`
  type the score — see [Search and vector search](docs/guide/search.md).

## Wiring

`defineMongo` checks a configuration and freezes it; `openMongo` opens what it
describes and gives a `Mongo`. Each export of a module that is a
`defineCollection` becomes a key on `mongo.db`, under the name it is
**exported** by; the definition's own `name` is the one on the server. Two
exports on one server collection are refused, and so is a key the driver's
`Db` already answers to (`command`, `watch`, `collection`, …).

```ts
// several databases, and GridFS buckets beside the collections
import * as buckets from './files';        // every `defineBucket` of the app

export const mongo = await openMongo(
	defineMongo({
		databases: {
			main: { uri: process.env.MONGO_URI!, collections, buckets },
			analytics: { uri: process.env.ANALYTICS_URI!, collections: events },
		},
	}),
);

await mongo.databases.main.users.create({ email: 'ada@example.com' });
await mongo.syncBuckets();                 // their indexes; `sync()` does not

await mongo.as(userId).transaction(async (tx) => {   // stamps createdBy
	const user = await tx.db.users.create({ email: 'ada@example.com' });
	await tx.db.avatars.put(Bun.file('ada.png'), {
		metadata: { userId: user._id },    // typed by the bucket's schema
	});
});                                        // a throw takes the file with the user
```

`mongo.db` is `never` once there are several databases: the name says which.
A single database is named `default`.

| Key of `defineMongo` | Default | |
| --- | --- | --- |
| `uri` | — | One of `uri` and `client`, never both. |
| `client` | — | A client the application opened. `close()` on the `Mongo` leaves it open, and other Mongos on it keep working. |
| `clientOptions` | `{}` | Passed to the driver with `uri`. Refused with `client`. |
| `database` | the URI's, else `test` | The database's name. |
| `collections` | — | `import * as collections from './models'`. |
| `options` | `{}` | The collection options of this package, for every collection. |
| `optionsFor` | `{}` | The same, per key, merged over `options`. |
| `autoSync` | `false` | Sync each collection before its first operation, and create each bucket's indexes before its first call. A bucket's first call inside a transaction then makes the driver run the body twice: call `syncBuckets()` at start-up instead. |
| `buckets` | — | `import * as buckets from './files'`: `@softistx/mongo/gridfs` buckets, on the scope beside the collections. |
| `bucketOptions` | `{}` | `validate`, `coerce`, `hash`, for every bucket. Not `session` or `autoSync`, and not without `buckets`. |
| `transactions` | `{}` | `{ retryTransient: false }` makes every transaction this Mongo starts run once, unless its call says `retryTransient: true`. The Mongo's, so beside `databases` for several. See [A default for the whole client](docs/guide/transactions.md#a-default-for-the-whole-client). |

`db`, `session`, `actor` and `autoSync` are not collection options here: the
wiring decides them, and one of them under `options` does not compile, while
one under `optionsFor` is refused by `defineMongo` — the types cannot see that
deep.

| Member of a `Mongo` | |
| --- | --- |
| `db` | The only database's scope; `never` with several, and it throws if read anyway. |
| `databases`, `clients` | Every scope and every `MongoClient`, under the database's name. |
| `actor`, `session` | What this `Mongo` stamps and runs in, if anything. |
| `as(actor)`, `withSession(session)` | **Another** `Mongo` over the same clients; the one it came from is unchanged. |
| `database(name, options?)` | **Another** `Mongo` on database `name` of the same client, synchronously: same collections, buckets, options and `autoSync`, the actor and the session (or transaction) carried, no new connection, and it cannot be closed. `{ from }` says whose collections, required with several databases (`{ from: 'main' }`), and `options` / `optionsFor` merge over the source's (source `options` < source `optionsFor` < derived `options` < derived `optionsFor`). `await tenant.sync()` syncs it explicitly. |
| `transaction(fn, options?)` | `fn` with a `Mongo` whose collections and buckets are all in the transaction. May run twice, unless `options.retryTransient` (else the config's `transactions.retryTransient`) is `false`. |
| `sync(options?)` | `SyncReport[]` per database, collections only. A deployment step. |
| `syncBuckets()` | Creates each bucket's four indexes, per database and bucket key. |
| `ping(options?)` | `PingResult` per database. Never throws; `timeoutMS`, 2 s by default, plus a 250 ms grace; `0` is not "no limit" here, it leaves only the grace. From mongodb 7.8 on the driver ignores `timeoutMS`, so a slow server is always reported by this timer, as a `ConnectionError`. |
| `close()` | Gives back what it opened. Idempotent; only the `Mongo` `openMongo` returned. |

```ts
// one database per tenant, derived per request
const tenant = mongo.as(userId).database(`tenant_${tenantId}`);
await tenant.db.users.create({ email: 'ada@example.com' });

// with several databases, say whose collections: `{ from: 'main' }`
mongo.database(`tenant_${tenantId}`, { from: 'main' });
```

It cannot be closed (`await using` on it throws `DERIVED` at the end of the
block), and it does not compile without `from` when the Mongo holds several
databases.

`MongoOf<typeof config>` is that `Mongo`'s type, for a service that declares
it rather than reading it off `await openMongo(…)`. `await using mongo = await
openMongo(…)` closes it at the end of the block.

For a **script** — a sync or a migration run from the repository — the
definitions can be read from disk instead:

```ts
import { connectMongo, discoverCollections, syncCollections } from '@softistx/mongo';

const mongo = await connectMongo(process.env.MONGO_URI!);
const definitions = await discoverCollections({ glob: 'src/**/*.model.ts' });
await syncCollections(mongo.db, definitions);
```

It gives `AnyCollectionDefinition[]` **with no types**: a glob is read at run
time, so a bundler cannot follow it and the compiler sees nothing. It **runs
under Bun** — the glob is `Bun.Glob` — and it imports each file it finds, so
their top level runs. It is for scripts, never for the wiring of an
application.

`WiringError` is what the wiring refuses — a configuration, a name or a call
that cannot work. It carries a `code` (`CONFIG`, `COLLISION`, `NO_DATABASE`,
`SEVERAL_DATABASES`, `TRANSACTION`, `DERIVED`, `DISCOVERY`) and the `database`
and `key` it is about, never a URI. It extends **`TypeError`**, so a `catch`
for one still matches. What a *query* throws is the `DataError` of
[Errors](#errors), unchanged. Every code, with the call that raises it, is in
[docs/guide/errors.md](docs/guide/errors.md#wiring-errors).

**What does not compile** — each a `@ts-expect-error` case in
`test/types/wiring.ts` and `test/types/wiring-buckets.ts`: a collection or a
bucket wired under a name the driver's `Db` has; `db.usrs`, or a field no
schema has in a `create`; `mongo.db` with several databases,
`mongo.databases.nowhere`, or `{ on: 'nowhere' }`; `optionsFor` under a key no
collection is wired under; `session`, `db`, `actor` or `autoSync` under
`options`; `as` with an actor of the wrong type, and `as` at all when the
collections stamp none or disagree; a bucket under a key a collection of the
same database already holds; metadata a bucket's schema does not describe;
`session` or `autoSync` in `bucketOptions`, and `bucketOptions` on a database
with no `buckets`.

**Wiring traps:**

- **A key the driver's `Db` has is refused twice**: by the types where the
  config is written, and by `openMongo` against the object itself — which is
  what catches a member a later driver release adds.
- **The scope is a `Db` underneath.** `Object.keys(mongo.db)` lists the
  collections, not the driver's members; a driver method read off it is
  bound, so `const { command } = mongo.db` works.
- **`openMongo` connects.** `defineMongo` does not, so a wrong URI throws
  where the `Mongo` is created, and a database that fails gives back every
  connection opened before it.
- **A client the config gave is never closed**, including by `await using`.
  Close it where it was opened.
- **`autoSync` is for tests and development.** In production `sync()` is a
  deployment step: it needs `dbAdmin`, and an index build is not in a
  transaction.
- **A `Mongo` from `as` or `withSession` cannot be closed**, and `close()` on
  it throws `WiringError` with the code `DERIVED`: the clients are the root's.
- **`discoverCollections` runs under Bun** (`Bun.Glob`), has no types, and
  does not survive bundling; a Node script calling it gets `Bun is not
  defined`.
- **Two collections that stamp actors of different types** leave `as`
  uncallable: one call could not stamp both.
- **`{ on }` is required at run time, not by the types**: two databases on
  one URI share a client and need none, so what decides is the number of
  *clients*. Without it, a `Mongo` holding two throws `TRANSACTION`.
- **A transaction body may run twice**, and reaches **one client's** databases:
  an operation on a database of another client carries a session that client
  does not own, and the driver refuses it.
- **A client handed over unconnected dies on a failed first connect.** Its
  implicit connect waits `serverSelectionTimeoutMS`, not `timeoutMS`, so `ping`
  keeps its deadline with a timer of its own, as it does for every client. If
  the connect fails, the driver closes the client: every later command throws `MongoTopologyClosedError`.
  Pass `await new MongoClient(uri).connect()`.
- **Bucket indexes are not created by `sync()`.** Call `syncBuckets()` beside
  it. Until one of them has run — or a database's `autoSync` has — every read
  of a file scans the whole chunks collection, and `@softistx/mongo/gridfs` says
  so once with an `NxgtGridFSMissingIndex` process warning.
- **With `autoSync`, a bucket's first upload inside a transaction runs the
  body twice**, and a stream source is spent by then: `@softistx/mongo/gridfs`
  refuses it with a `TypeError` and the transaction commits nothing. Call
  `syncBuckets()` at start-up, before any transactional upload.
- **`mongo.db` throws `SEVERAL_DATABASES` with several databases**, where its
  type is already `never`: the message names the databases to read instead.

The [wiring guides](docs/guide/wiring/configuration.md) have the details of
each: [configuration](docs/guide/wiring/configuration.md), the
[`db` scope](docs/guide/wiring/db-scope.md), the
[actor and transactions](docs/guide/wiring/actor-and-transactions.md),
[syncing](docs/guide/wiring/sync.md), [files](docs/guide/wiring/files.md),
[health](docs/guide/wiring/health.md) and
[`discoverCollections`](docs/guide/wiring/discover-collections.md).

## Tenancy

`scopeToTenant(collection, tenantId)` binds a collection to one tenant, so no
query builds its own tenant filter. It needs a collection whose schema declares
the tenant field (`tenantId` by default; `tenantField` spreads it in):

```ts
import {
  defineCollection,
  getCollection,
  id,
  scopeToTenant,
  tenantField,
} from '@softistx/mongo';
import { z } from 'zod';

const notes = defineCollection({
  name: 'notes',
  schema: z.object({ _id: id(), ...tenantField, text: z.string() }),
  softDelete: true,
});

const mine = scopeToTenant(getCollection(db, notes), tenantId);
await mine.create({ text: 'hello' }); // stamped with tenantId
await mine.findMany({ filter: { tenantId: other } }); // still only tenantId's rows
await mine.update(id, { $rename: { text: 'tenantId' } }); // TypeError
```

Every filter gets the tenant set over whatever the caller wrote (an empty
filter on `deleteMany`, `hardDeleteMany` or `updateMany` is still refused),
`create` and `createMany` stamp it, a write by id checks ownership first
(another tenant's document is a `NotFoundError`), a patch that touches the
tenant field is a `TypeError` (under an operator the field is refused at run
time only, not by the types), and `paginateByCursor` binds its cursors to the
tenant. Another field name: `scopeToTenant(c, id, { field: 'orgId' })` with
`tenantFieldOf('orgId')`; `isTenantOwned` tells whether a definition has the
field. Not on a scope: `upsert`, `distinct`, `groupBy`, `aggregateRead`, `populate` and
page-number `paginate`; `raw` and `aggregate` are not scoped either. See
[Tenancy](docs/guide/tenancy.md).

## Text search

`@softistx/mongo/search` finds each typed word **inside** the stored words
(`artin` finds `Éloïse Martin`), accents, case and ligatures folded, words
ANDed in any order. Keep a derived, indexed array and query it:

```ts
import { searchFilter, searchWords } from '@softistx/mongo/search';

// on every write: searchWords: searchWords(`${doc.name} ${doc.email ?? ''}`)
// index: { searchWords: 1 }
const found = await collection.findMany({ filter: searchFilter(typed) }); // {} when nothing was typed
```

A collection that keeps its text unfolded can use
`searchFilter(typed, { field: ['name', 'city'], mode: 'raw' })` (built on
`foldedPattern(word)`): it matches accents (stacked ones too, and `đ`, `ø`,
`ł`) and `œ`/`æ`/`ß`, in any script and in composed (NFC) or decomposed (NFD)
text, without a derived field, but a raw query cannot use an index well, so it
suits small or tenant-scoped collections.

The derived fields fold those letters too (`duc` finds `Đức`). A value stored by
an earlier version keeps them until you
[recompute it](docs/guide/text-search.md#recompute-stored-fields).

`searchFilter(typed, { field, maxWords = 4, mode })`, `searchWords`,
`searchKey`, `searchText`, `foldedPattern` and `escapeRegex` are documented, with the index
recipe and a migration from an anchored `^word` helper, in
[docs/guide/text-search.md](docs/guide/text-search.md).

## Not included

- **No aggregation pipeline builder.** The helpers above cover the common
  cases; `.aggregate()` is the driver's own, given only the collection's
  session, and `raw` is untouched.
- **No migration files or CLI.** Migrations are a list in code, run from a
  script of yours: nothing reads a directory, and there is no binary to
  configure.

## API

| export | what it is |
| --- | --- |
| `scopeToTenant(collection, tenantId, { field? })`, `tenantField`, `tenantFieldOf`, `isTenantOwned` | a collection bound to one tenant, and its marker |
| `defineCollection(config)` | a collection: name, schema, stamps, options, indexes, validation |
| `id`, `objectId`, `timestampField`, `deletedAtField`, `versionField`, `actorFieldOf` | the field builders |
| `toObjectId`, `toObjectIds`, `tryObjectId`, `objectIdParam` | a string from outside as an `ObjectId` |
| `isValidObjectId`, `isObjectIdString`, `isObjectId` | the checks behind them |
| `connectMongo(uri, options?)`, `closeMongo()`, `MongoConnection`, `PingResult` | a shared client, closed with its last holder |
| `OrderPathOf` | a field or dotted path into a nested object, for `paginateByCursor`'s `orderBy` |
| `FilterOf`, `NewOf` | a filter and a create, with the strings the collection reads allowed in them |
| `UpdateOptions` | what `update` and `updateMany` take after the patch: `{ audit: false }` for a silent update; `updateMany` also takes `{ withDeleted: true }` with an `$addToSet`/`$pull` patch. Not the driver's `UpdateOptions` |
| `NewDocumentOf`, `Patch`, `ManyPatch`, `BookkeepingPatch` (the `$addToSet`/`$pull` patch `updateMany` takes with `withDeleted: true`), `ExpectedVersion`, `WritableDocumentOf`, `WritableFieldOf`, `WritablePath`, `RemovablePath`, `StampNameOf`, `VersionNameOf`, `SetByCollection`, `FixedOnUpdate` | what a write may say |
| `DistinctOf`, `Group`, `GroupKeyOf`, `GroupByOptions`, `Measure`, `Measures`, `NumericFieldOf`, `Populated`, `Relations`, `ByRelation`, `OnRelation`, `ReferenceFieldOf`, `RelatedCollection`, `AggregateReadOptions` | what `distinct`, `groupBy`, `aggregateRead` and `populate` take and give |
| `SearchIndex`, `VectorField`, `AutoEmbedField`, `VectorFilterField`, `VectorSearchDefinition`, `FullTextDefinition`, `ResolvedSearchIndex`, `SearchPath`, `Scored`, `ScoreMeta`, `ScoreStage`, `LiveSearchIndex`, `SearchIndexDiff` | what `searchIndexes`, `withScore` and the search-index diff take and give |
| `SearchUnavailableError`, `isSearchUnavailable` | the error for a server with no mongot, and the test for a raw driver error |
| `WriteStageError` | what `aggregateRead` throws for a `$out`, a `$merge` or a stage it cannot read (`code: 'WRITE_STAGE'`, `stage`, `path`) |
| `getCollection(dbOrClient, definition, options?)` | the typed collection, driver methods included |
| `UpsertOf`, `UpsertArgs` | what `upsert` writes, and what `beforeUpsert` is given |
| `CollectionHooks<Def>` and its pieces | hooks around the writes |
| `ChangeOf<Def>`, `ChangeOptions<Def>`, `ChangeSubscription` (`ready`, `closed`, `resumeToken`, `position`, `close`), `ResumeToken` | what `onChange` hands over and takes |
| `syncCollection`, `syncCollections`, `syncAll` | create and bring in line, with `dryRun` |
| `registeredCollections`, `clearCollectionRegistry` | what `syncAll` covers |
| `resetAutoSync(db?)` | forget the syncs `autoSync` has run |
| `withTransaction(clientOrSession, fn, options?)`, `WithTransactionOptions` | a transaction, joined when nested; the options add `retryTransient` to the driver's |
| `toMongoJsonSchema(schema)` | a Zod schema as a MongoDB `$jsonSchema` |
| `encodeCursor`, `decodeCursor`, `pageWindow`, `cursorLimit`, `toPage` | the pagination pieces, for a list this package does not produce. The three that refuse — `decodeCursor`, `pageWindow`, `cursorLimit` — take an optional last argument naming the call, which they put in the message. A cursor `paginateByCursor` wrote with a `scope` carries a hash of it in its key (`<field>:<dir>#<hash>`), so `decodeCursor(cursor, '<field>:<dir>')` refuses it with "it was written for another scope": the expected key is for cursors you encoded yourself |
| `DataError` and its subclasses, `toDataError` | the errors |
| `defineMongo(config)`, `openMongo(config)`, `Mongo`, `MongoOf`, `MongoConfig`, `MongoConfigInput`, `TransactionsConfig`, `MongoActor`, `MongoTransactionOptions`, `WiredCollectionOptions`, `WiredBucketOptions` | the [wiring](#wiring): a checked configuration, and the object it opens |
| `WiringError`, `WiringErrorCode`, `WiringErrorOptions` | what the wiring refuses, a `TypeError` with a `code` |
| `discoverCollections(options)`, `DiscoverOptions` | definitions read from a glob, for scripts, under Bun |
| `DbScope`, `SoleScope`, `DbName`, `DbMemberName`, `DatabaseConfig`, `CollectionsIn`, `CollectionsOf`, `BucketsIn`, `BucketsOf`, `BucketSyncReport`, `NoCollision`, `NoBucketCollision`, `NoOwnedBucketOption`, `NoTransactionsInDatabase`, `NoBucketsToOption`, `Unwired` | the types the wiring is written with |
| `defineMigration`, `migrate`, `rollback`, `migrationStatus`, `MigrationError`, `MigrationLockedError` | from `@softistx/mongo/migrations`: migrations, in code |
| `defineBucket`, `getFiles` | from `@softistx/mongo/gridfs`: a bucket, described once and bound to a database |
| `TypedBucket`, `TypedPutOptions`, `PutOnceOptions` | what a bound bucket is, and what its writes take. `PutOnceOptions` is the same without `id` |
| `FileHandle` | a file that has been found, not read: `bytes`, `text`, `json`, `blob`, `stream`, `response` |
| `parseRange` | a `Range` header read against a known size, for a handler that serves bytes itself |
| `resetBucketSync` | forgets what `autoSync` and `putOnce` have already created, per database. `drop()` calls it; call it yourself when an index goes from outside this process |
| `diffIndexes`, `normalizeIndex`, `validationMatches`, `diffCollectionOptions` | what `sync` compares with |

`CollectionOptions` turns the behaviours off one by one: `softDelete`,
`touchUpdatedAt`, `optimisticLock`, `validate: 'off'`, `coerce: false`,
`maxPageSize`, `cursorScope`, `autoSync`, `hooks`, and it names the database with `db` when
you pass a client.

## What does not compile

The schema types more than the documents. These are compile errors, each one
kept as a test in `test/types/` — `strictness.ts`, and the files named
after the block:

```ts
await collection.findMany({ sort: { nope: 1 } });        // no such field
await collection.findMany({ sort: { email: 'up' } });    // not a direction
await collection.findMany({ projection: { nope: 1 } });  // no such field
await collection.findMany({ projection: { email: 2 } }); // 0, 1 or an operator
await collection.update(id, { $set: { nope: 1 } });      // no such field
await collection.update(id, patch, { session });          // not an option: withSession(session)
await collection.update(id, patch, { audit: 'no' });       // a boolean
await collection.update(id, { $set: { email: 1 } });     // email is a string
await collection.update(id, { $inc: { email: 1 } });     // not a numeric field
await collection.update(id, { $push: { title: 'x' } });  // not an array field
await collection.update(id, { id: 'abc' });              // id is computed
await collection.create({ email, version: 1 });          // the collection keeps it
await collection.create({ email, createdAt: '2024' });   // a timestamp is a Date
await collection.update(id, { createdAt: new Date() });  // fixed once created
await collection.update(id, { $inc: { version: 1 } });   // not through an operator either
await collection.update(id, { deletedAt: null });        // `delete` and `restore`
await collection.update(id, { _id: other });             // an _id never changes
await collection.update(id, { $set: { _id: other } });   // through any operator
await collection.upsert({ email }, { _id: other });      // not in the values
await collection.upsert({ email }, { nope: 1 });         // no such field to write
await collection.upsert({ email }, { version: 1 });      // the collection keeps it
await collection.upsert({ email }, { createdAt: date }); // a create's to give, not this
await collection.upsert({ email }, { createdBy: id });   // and the actor
await collection.upsert({ email }, { $set: { … } });     // an upsert is a pipeline
await collection.upsert({ email }, { id: 'x' });         // id is computed here too
await tickets.update(id, { version: 3 });                // the version is `revision` there
await collection.updateMany(filter, { version: 3 });     // no expected version for many
collection.as('not-an-object-id');                       // the schema types the actor
posts.as(someone);                                       // posts stamp no actor
await members.groupBy('level', { measures: { n: { sum: 'name' } } });  // not a number
await members.groupBy('level', { measures: { count: { sum: 'score' } } }); // count is taken
await members.populate(found, { team: { from: teams, by: 'name' } });  // not a reference
await members.populate(found, { name: { from: teams, by: 'teamId' } }); // name is a field
await migrate(client, migrations);                       // a Db, not a client
await migrate(db, migrations, { to: backfill });         // `to` is the migration's id
defineMigration({ id: 'x', up: () => {} });              // up is awaited
```

The aggregation cases are in `test/types/aggregation.ts`, the stamp cases in
`test/types/stamp-writes.ts` (the `_id` ones included), the migration cases
in `test/types/migrations.ts`.

A migration is refused structurally: an object shaped like one that did not go
through `defineMigration` compiles, and skips its id check.

What is **not** checked: the tail of a dotted path, and a `filter`, which stays
the driver's `Filter` — rebuilding it would mean reimplementing every query
operator, and getting it subtly wrong is worse than being honest about it.

## Traps

- **A stored search key is only as new as the code that wrote it.** `searchKey`
  now folds `đ`, `ð`, `ø`, `ł`, `ħ`, `ŧ` and the dotless `ı`; a stored
  `searchWords` or `searchText` written before still holds them, so a typed
  `đ` no longer matches it until you
  [recompute the stored fields](docs/guide/text-search.md#recompute-stored-fields).
- **An `autoSync` tenant database first touched inside a transaction fails
  its commit with 112.** When the transaction already wrote to another
  database, `autoSync` creates the tenant collection outside the session while
  the transaction creates it implicitly, and the commit fails with
  `WriteConflict` ("Collection namespace … is already in use", a
  `TransientTransactionError`; measured with `retryTransient: false`). Sync the
  tenant database before the transaction (`await tenant.sync()`), as for a
  bucket's first upload.
- **A tenant database nobody synced has no indexes and no validator.** A
  first write creates the bare collection — even inside a `transaction`, mongod
  creates it implicitly — so unique indexes are not enforced and existing
  duplicates then make the later sync fail. A Mongo from
  `mongo.database(name)` is not synced for you: call `await tenant.sync()`, or
  set `autoSync`, which runs outside the session before the first operation.
- **A default `cursorScope` refuses the cursors issued without one.** Setting
  it on a collection whose calls passed no `scope` makes every cursor already
  handed out an `InvalidCursorError`; set it to the very string your calls
  passed and they stay valid. A call's `scope: null` is a `TypeError`, not
  the default.
- **A document that was read is not a create.** It carries its version, its
  `deletedAt` and its actors, which a create refuses. Take the stamps out
  first, or copy it with `raw`.
- **A body carrying its own `_id` is not a patch.** `update`, `updateMany` and
  `upsert` refuse any `_id` in what they write, even the document's own and
  even `undefined` (since 0.18.0). What newly breaks is a whole document
  spread back into an update: `update(id, { ...doc, title })` where `doc`
  came from a `raw` or driver read, from a client body with `id` taken off,
  or from a collection whose schema declares its own `id`. On a collection
  that keeps no stamps — where nothing else in the document is refused — it
  used to go through as no change to `_id`; it throws now. (A spread of this package's
  own `getById` result already threw in 0.17, on `id`.) Take `_id` out
  first: `const { _id, ...patch } = doc`.
- **`{ audit: false }` is silent in this process, not on the server.**
  The stamps stay as they were and no `after` hook runs, but MongoDB's change
  stream still carries the write, so `onChange` hears it and its `fields.set`
  names what was written.
- **The lock does not see a silent write.** It raises no version, so an update
  that read the document before a silent write still succeeds at its old
  version, and two silent updates never conflict. Do not read-modify-write
  the same field through both.
- **A `session` is not an update option.** `update(id, patch, { session })`
  is a compile error and a `TypeError` at run time. Bind the collection:
  `collection.withSession(session).update(id, patch, { audit: false })`.
- **A version in an update is a condition, not a value.** `{ version: 3 }`
  never sets the version to 3: it makes the update fail unless the document is
  at 3, and the update then leaves it at 4.
- **There is no ambient session.** An operation inside `withTransaction` that
  was not given the session is not part of the transaction. Use
  `collection.withSession(session)` for every one of them.
- **A driver method other than `aggregate` does not take the collection's
  session.** `withSession` binds this package's methods and `aggregate`;
  `collection.countDocuments(…)` is the driver's own, so it wants `{ session }`
  in its options like anywhere else. The session is on the collection as
  `collection.session` when you need to pass it along. `raw.aggregate` takes
  none either.
- **Under `exactOptionalPropertyTypes`, the driver refuses `session:
  undefined`.** A hook's, a migration's and a collection's `session` is
  `undefined` outside a transaction, and the driver types its option
  `session?: ClientSession`, so `{ session }` stops compiling there. Pass
  `session ? { session } : {}`; it sends the same command.
- **`estimatedDocumentCount` counts writes that have not committed.** It reads
  the storage engine's metadata rather than the documents, so it is not
  transactional and it is not exact — a document inserted by an open
  transaction is already in its answer. `count` queries, and is the one to
  assert on.
- **`$jsonSchema` is not JSON Schema.** MongoDB rejects `$ref`, `$schema`,
  `default`, `format` and `id`, has no `integer` type, and treats a keyword it
  does not know as an error rather than ignoring it. `toMongoJsonSchema`
  inlines every `$ref` and keeps only what MongoDB knows — so **a recursive
  schema cannot be a validator**, and it throws rather than writing one that
  would be refused.
- **A whole number is not an `int` past 32 bits.** `z.int()` becomes
  `bsonType: ['int', 'long', 'double']` with `multipleOf: 1`, because the
  driver sends a large integer as a double. A validator that asked for `int`
  alone would refuse a number your own schema accepts.
- **The validator is strict about unknown fields.** `z.object()` gives
  `additionalProperties: false`, so a field that is written but not in the
  schema is refused. `z.looseObject()` is the way out.
- **Existing documents are never checked** until they are modified: adding a
  validator to a full collection refuses nothing retroactively, and
  `validationLevel: 'moderate'` keeps it that way for updates too.
- **Writing a validator needs `dbAdmin`.** `collMod` is not granted by
  `readWrite`. Sync with a deployment credential, not the application's.
- **A stamp's name is not `deletedAt`.** It is whatever the option called it,
  and every filter, patch and index is typed against that name — indexing
  `deletedAt` on a collection that renamed it to `removedAt` is a compile
  error, not a silently useless index.
- **A stamp option turns a behaviour on; a field does not.** Declaring
  `deletedAt` in the schema by hand leaves `delete` a real delete. Doing both
  throws: the field would be added twice.
- **A time-series collection cannot have a validator.** MongoDB refuses it at
  creation and refuses the later `collMod` too, so `validation.level` defaults
  to `'off'` there and asking for anything else throws.
- **A hook that writes to its own collection runs the hooks again.**
  `context.collection` is the collection the write runs on, hooks included:
  an `afterCreate` that creates in the same collection recurses. Write
  through `collection.raw`, or another collection, instead.
- **A misspelt field in a `before` hook's answer compiles.** TypeScript does
  not check a returned literal for extra properties, so
  `({ values }) => ({ values: { ...values, emial } })` is accepted, and the
  schema then drops `emial` without a word. The same mistake passed to
  `create` directly is refused.
- **A filter is checked before the hooks run.** `deleteMany({})` is refused
  even when a hook would have narrowed it, and no hook runs for it.
- **An `after` hook is not part of the write.** When it throws, the document
  is already stored. Run the write in `withTransaction`, and write through
  `context.session`, when the two must stand or fall together.
- **Change streams need a replica set.** A standalone `mongod` refuses them;
  a single-node replica set is enough, which is what this package's own specs
  run on.
- **`populate` matches ids by type, not by collection.** Any `ObjectId`
  field can point to any collection keyed by `ObjectId`; the type checks the
  kind of id, and nothing more can. A `by` naming the wrong collection
  compiles and finds nothing.
- **`populate`'s `$in` holds every id at once.** One query per relation is
  the point, but a page of ten thousand documents makes a filter of ten
  thousand ids: page first, then populate.
- **Close a shared client through its connection.** `mongo.client.close()`
  skips the count: the closed client stays shared, and every later
  `connectMongo` for that URI gets it, dead, until `closeMongo()`.
- **A connect that `closeMongo()` interrupts rejects with a `ConnectionError`.**
  At shutdown a request still connecting fails rather than getting a closed
  client: `if (error instanceof ConnectionError) return c.json({ error: 'shutting down' }, 503);`.
- **Without post-images, an update's `document` is today's.** It is looked up
  when the change is read, so two quick updates can both arrive with the
  second one's document, and an update read after a hard delete arrives with
  `document: undefined`. Enable `changeStreamPreAndPostImages` when the exact
  state after each change matters.
- **Without pre-images, a hard delete is not filtered.** It carries no
  document to match, so a subscription with a `filter` still hears every
  hard delete. Ignore the ids you never saw, or enable pre-images.
- **Without pre-images, a soft delete is read from the event alone.** An
  update that sets the stamp is a `delete`, even on a document that was
  already deleted; one that clears it is a `restore`, even on one that was
  not. A replacement that leaves the stamp set is a `delete`, and one that
  clears it an `update`: nothing says it was deleted before. Writes through
  this package never meet these cases; the driver's own methods can.
- **`closed` rejects when nobody handles an error.** Like an `error` event
  nobody listens to, that ends the process if nothing awaits it. Pass
  `onError`, or await `closed`.
- **`autoSync` remembers across a dropped database.** The memo is what makes it
  sync once rather than before every call, and `dropDatabase` does not clear
  it. `resetAutoSync(db)` does. A bucket keeps a memo of its own, and
  `resetBucketSync(db)` — from `@softistx/mongo/gridfs` — is what forgets it. A
  bucket's own `drop()` calls it, for the whole **database**, since the memo
  is kept per database: dropping one bucket forgets every bucket of it. What
  is left is an index taken away from outside this process — by hand, by
  another process, by `dropDatabase` — after which `putOnce` believes it has
  the index it elects on. Call `resetBucketSync(db)` when that happens. A
  test that empties its database between cases calls both.
- **A duplicate key from a bulk write carries no values.** MongoDB puts
  `keyPattern` and `keyValue` on a single write's error only; for
  `createMany`, `ConflictError.keys` is parsed out of the message and `values`
  is `undefined`.
- **`updateMany` and `deleteMany` refuse an empty filter.** Pass
  `{ _id: { $exists: true } }` to mean every document, so that a filter built
  from a variable that came out empty cannot rewrite the collection.
- **Rebuilding an index drops it first.** MongoDB cannot alter an index in
  place, so `sync` drops and recreates one whose options changed: there is a
  window with no index, and on a large collection the rebuild is not free.
- **Coercion reads the schema, not the value.** A field the schema does not
  declare an `ObjectId` or a `Date` keeps whatever you sent, so a string on a
  field typed `z.string()` that happens to hold 24 hexadecimal characters stays
  a string — and a filter on a field the schema does not mention at all is
  passed to the server untouched. It also never guesses: a number is not a
  date, a string of any other length is not an id, and a date is only
  `2026-01-01` or a time with a zone on it — `'5'`, `'2026'`, `'2026-02-31'`
  and `'2026-01-01T00:00'` are all things `new Date` reads and none of them
  means one instant, so all four are left as the strings they are.
- **Coercion never throws, so a malformed id is a 404 and not a 400.**
  `getById('nope')` hands the string on, matches nothing and raises
  `NotFoundError`. Call `toObjectId` or `objectIdParam` where you want the
  refusal to be its own answer.
- **`coerce: false` does not narrow the types.** An `ObjectId` field still
  takes a string at compile time, because the option is read at runtime and
  the definition alone decides the types. With it off, passing one sends a
  string to the server, which matches nothing.
- **A `before` hook sees an id, a filter and `values` already converted, and
  a `patch` not.** The conversion runs first for `args.id`, `args.filter` and
  `args.values`, so a 24-hex string reaches the hook as an `ObjectId` — which
  is what the hook types promise. `args.patch` is the caller's object as they
  wrote it, converted after the hook has had it, so a hook reading a field
  out of a patch may find a string where the same field in `values` would be
  an `ObjectId`. `toObjectId` is the way to be sure.
- **`new ObjectId(undefined)` is a fresh id, not an error.** So is
  `new ObjectId(null)`. A missing route parameter turns into a valid id that
  matches nothing, and the bug surfaces as an empty result rather than as a
  failure. Use `toObjectId`, which throws, or `tryObjectId`, which answers
  `undefined`.
- **`id` is computed, not stored.** It is on every document a repository
  returns, and on none in the collection: a filter or a patch keyed on it would
  match nothing, so both are compile errors. Query on `_id`. A schema that
  declares an `id` field of its own keeps it, untouched.
- **`$setOnInsert` does nothing in a patch.** It is in the update operators,
  because it is one of MongoDB's, but `update` never inserts: on a document
  that is not there it throws `NotFoundError`. Use `upsert`, which is built
  for that and fills the stamps.
- **An upsert's filter is written, not only matched.** MongoDB seeds an
  inserted document from the filter's equality conditions — from inside
  `$and` and `$or` as well, measured — so `{ rank: { $gt: 5 } }` would insert
  a document with no `rank` at all, and `{ nope: 1 }` a document with a
  `nope`. Each of those is a `TypeError` here rather than a document the
  validator then refuses — or, with no validator, keeps. The whole list is in
  [Upsert](#upsert).
- **An upsert needs every required field, even when it matched.** The check
  that an insert *could* happen runs before the server is asked, and nothing
  here knows which half will run. On a collection with a required field that
  has no default, `upsert({ email }, {})` is a `ZodError` naming that field
  even though the document exists. `findFirst` and `update` are the pair to
  reach for there.
- **An upsert filtered on `_id` fills holes the other one leaves.** The
  server seeds an inserted document from the filter, so `$_id` is missing
  during an insert — and that is how an upsert tells its two halves apart.
  A filter that names `_id` takes the signal away, and each field then falls
  back to its own absence: on the half that matched, a field the stored
  document is **missing** is filled from the schema's default, and an absent
  `createdBy` from the actor upserting now. A value stored as `null` is left
  alone either way. Only a collection keyed by something the server cannot
  generate — a string `_id` — has to filter that way; everywhere else the
  update half writes exactly what it was asked to write.
- **An upsert cannot see a soft-deleted document.** It is scoped to the live
  ones like every other write, so an upsert on a deleted document's key
  inserts a new one, and a unique index answers `ConflictError`.
- **A filter does not refuse a field the schema has no idea about**, except in
  an upsert. `findMany({ filter: { nope: 1 } })` compiles and matches nothing:
  the driver's `Filter<T>` is intersected with `Document`, whose index
  signature takes every key, and omitting a key from an index signature leaves
  the index signature. Sorting, projecting and patching **are** checked —
  those types are written here — so a misspelt field is caught everywhere but
  in a filter. `upsert` checks its filter at run time, because it would
  otherwise store the misspelling.
- **GridFS takes no session, so this package does not use it for the bytes.**
  Measured on mongodb 7.6.0: neither `openUploadStream`, nor
  `openDownloadStream`, nor `GridFSBucket.delete`, nor `rename` has a
  `session` option — a write through the driver's bucket leaves the
  transaction it was asked to run in, without a word. `@softistx/mongo/gridfs`
  writes and reads the chunk documents itself, which is what makes
  `withSession` mean anything. `files.raw` is still the driver's bucket, and
  still takes no session: it is an escape hatch, not a transactional one.
- **GridFS stores no content type.** The field was dropped in the
  specification's first revision, and the driver drops the option with it —
  measured: `openUploadStream(name, { contentType })` writes no such field.
  This package keeps the type, and the digest, in `metadata.contentType` and
  `metadata.sha256`, which is why a bucket's schema may not declare either
  name — and why writing either one through `put({ metadata })` is a
  `TypeError`, on a bucket that describes no metadata at all and on one bound
  `validate: 'off'` as much as on any other. Pass the type as `type`, and let
  the digest be taken.
- **A file is found whole, and only reading it says otherwise.** Nothing in
  MongoDB ties the `files` document to its chunks, so a chunk removed by hand
  or an interrupted write from another client leaves a file whose `length`
  promises bytes that are not there. `get` still answers, and `size` is
  whatever the document claims; the failure comes when the bytes are read.
  A chunk that is absent raises `CorruptFileError` naming its number, one
  that is present but **short** — which leaves no gap to notice — raises it
  naming the file and both counts, and one whose `data` is not bytes at all
  raises it naming the chunk, the file, the bucket and the type it found.
  None of them ever reads quietly short.
- **Chunks with no file are nothing's to clean up.** `delete` works from a
  `files` document, so chunks an interrupted write left behind have to be
  removed from the chunks collection directly. That is a maintenance pass
  over a bucket nothing is writing, **not** a `catch`:

  ```ts
  import type { ObjectId } from 'mongodb';

  // GridFS allows any `_id`; widen this if the bucket holds another kind.
  type FilesId = ObjectId | string | number;
  const collections = files.definition.collections;
  const stored = db.collection<{ _id: FilesId }>(collections.files);
  const chunks = db.collection<{ files_id: FilesId }>(collections.chunks);

  // A cursor, not `distinct`: a bucket big enough to accumulate leftovers
  // is big enough for `distinct`'s 16 MB cap — measured, it fails outright
  // at 900 000 ids rather than doing less.
  for await (const { _id } of chunks.aggregate<{ _id: FilesId }>([
  	{ $group: { _id: '$files_id' } },
  ])) {
  	// The files collection, not `files.exists`: that one answers `false`
  	// for an id it cannot read as an `ObjectId`, which is right for a
  	// route and fatal here — another client's file, stored under an id of
  	// its own, would have its bytes swept out from under it.
  	if (await stored.findOne({ _id }, { projection: { _id: 1 } })) continue;
  	await chunks.deleteMany({ files_id: _id });
  }
  ```

  It assumes nothing is writing to the bucket while it runs, and the same
  check inside a `catch` would be a guess. The errors that report
  leftover chunks name the id, and by the time anything acts on it a writer
  that was only slow can have landed its document, or another caller can have
  stored a whole file there — and one of the four `ConflictError`s `putOnce`
  raises, the digest-mismatch one, is raised **because** a file holds that id.
  Deleting on it destroys bytes somebody can still read, and leaves a file
  `get` answers for that no read can satisfy. `files.delete(id)` is the only
  thing that should ever take a stored file's chunks.

  A `putOnce` error is not how leftovers arise, only how someone finds out: a
  `put` killed mid-upload leaves chunks under an id nothing will ever claim,
  and both cleanup paths are best-effort by design — a chunk left behind
  costs a little space, where a failed delete that threw would cost the
  caller its answer.
- **Nothing creates a bucket's indexes on its own, except `putOnce`.** The
  driver builds two of them on its first upload, and this package does not
  upload through the driver — see the session trap above — so that safety net
  went with it. `putOnce` is the one call that puts it back, because the
  unique `{ files_id, n }` index is half of how it elects between two callers.
  Without `syncIndexes()` at start-up or `autoSync` on the bucket, every read
  is a scan of the whole chunks collection, and the documents examined grow
  with the size of the bucket rather than of the file. The first read of such
  a bucket emits one `process.emitWarning` with
  `code: 'NxgtGridFSMissingIndex'`, once per database and bucket per process,
  because nothing else about a bucket says it is unindexed. `syncIndexes` runs in
  the bucket's session, so mongod refuses it inside a transaction; `autoSync`
  drops the session for that reason.
- **A stream is read once, and a transaction's callback may run twice.** The
  driver retries it from the start on a transient error — a bucket's first
  upload with `autoSync` fails its commit with 112 and is one — and a stream
  the first run read is spent. `put` and `putOnce` refuse a `ReadableStream`
  that was read or is locked, a `Response` whose body was used, a node
  `Readable` that was read, ended or destroyed, and a generator they read
  before, with a `TypeError`
  (`put on "avatars": this stream was already read, …`) thrown before any
  chunk is written, so the transaction commits nothing. They used to store it
  as a file of 0 bytes, with no error. **Not detected**: an iterable that
  hands out a new iterator over a one-shot resource (a wrapper returning
  `stream.values()`), or a generator the caller drained before `put` — those
  are stored as whatever is left. Pass the stream itself or bytes; read a
  request body into bytes before the transaction, or pass a `Blob` or a
  `Bun.file`, which are read afresh.
- **`uploadDate` is not unique.** Two files written in the same millisecond
  share it, so the listing orders on `uploadDate` **and** `_id`. A cursor
  written for one order is refused by the other.
- **A read is never checked against the schema.** `validate` is about writes:
  `findOne` and the rest return the driver's document with `id` added on
  (`collection/operations/reads.ts`), and nothing parses it. So a document
  written by `raw`, by a migration, or before a field was added comes back
  typed as if the field were there and is `undefined` at run time, and the
  failure surfaces wherever the handler reads it rather than at the read. If
  that matters, parse what you read: `users.schema.parse(document)`.
- **`validate: 'off'` also turns the schema's defaults off.** Filling them is
  what parsing does: a field like `name: z.string().default('')` stays absent.
  The stamps the collection keeps are still filled, and the driver still
  generates an `_id`.
- **The driver retries a transaction's callback** on a transient error, for up
  to 120 seconds, so `fn` must be safe to run twice — and must not swallow
  errors, or the driver cannot tell whether the transaction was aborted.
- **A migration without a transaction runs again after a failure.** It is not
  recorded, so the next `migrate` starts it over, on top of what it did
  before failing: write it so a second run changes nothing more. In a
  transaction, only what `up` does outside the session can happen twice.
- **`session.abortTransaction()` inside the callback resolves.**
  `withTransaction` returns the callback's value; it does not throw.

## Testing against a real MongoDB

Transactions need a replica set, which a standalone `mongod` is not. This
package's own specs run against a single-node replica set from
`mongodb-memory-server-core`, with no Docker; the same works in any consumer's
test suite.

## Documentation

- [docs/README.md](docs/README.md) — the guide index: one row per page, and
  when to read it.
- [docs/troubleshooting.md](docs/troubleshooting.md) — an error message, why
  it happens, and the line that prevents it.
- [docs/roadmap.md](docs/roadmap.md) — what is next, what shipped, and what
  is not planned.
- [Wiring guides](docs/guide/wiring/configuration.md) — the configuration,
  `mongo.db`, the actor, sessions and transactions, syncing, files, health
  and `discoverCollections`.

The guide pages, each with its own examples:
[collections](docs/guide/collections.md),
[documents](docs/guide/documents.md),
[search](docs/guide/search.md),
[upsert](docs/guide/upsert.md),
[hooks](docs/guide/hooks.md),
[sync](docs/guide/sync.md),
[pagination](docs/guide/pagination.md),
[tenancy](docs/guide/tenancy.md),
[transactions and locking](docs/guide/transactions.md),
[change subscriptions](docs/guide/changes.md),
[aggregation](docs/guide/aggregation.md),
[errors](docs/guide/errors.md) (`WiringError` included),
[connecting](docs/guide/connecting.md),
[migrations](docs/guide/migrations.md),
[files (GridFS)](docs/guide/gridfs.md).

## License

MIT
