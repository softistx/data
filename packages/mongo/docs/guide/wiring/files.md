# Files

GridFS buckets, wired the way the collections are: declared once in the
configuration, reached off the Mongo under the key they are exported by, and
run in the Mongo's session — so a file written inside `mongo.transaction` commits
or rolls back with the documents written beside it.

The buckets themselves are [`@softistx/mongo/gridfs`](../gridfs.md)'s:
`defineBucket` describes one, and what the Mongo hands back is the
`TypedBucket` its `getFiles` builds. This page is about the wiring; the
bucket's own calls — `put`, `putOnce`, `get`, `serve`, `paginate`, `delete` —
are documented there.

```ts
// src/files/index.ts
import { objectId } from '@softistx/mongo';
import { defineBucket } from '@softistx/mongo/gridfs';
import { z } from 'zod';

export const avatars = defineBucket({
	name: 'avatars',
	metadata: z.object({ userId: objectId(), width: z.int().optional() }),
});
export const uploads = defineBucket({ name: 'uploads' });

// src/db.ts
import { defineMongo, openMongo } from '@softistx/mongo';
import * as buckets from './files';
import * as collections from './models';

export const mongo = await openMongo(
	defineMongo({ uri: process.env.MONGO_URI!, collections, buckets }),
);

const file = await mongo.db.avatars.put(Bun.file('ada.png'), {
	metadata: { userId: '68ca1f0f2b1c4d5e6f7a8b90' },
});
file.metadata.userId;          // an ObjectId: the metadata is typed
```

## Declaring the buckets

`buckets` is a module object, as `import * as buckets` gives it — the same
shape as `collections`, and it may even be the same module. Each export that
is a `defineBucket` becomes a key on the scope, under the name it is
exported by; anything else in the module is left out. The export name is the
key the application reads (`db.avatars`), and the bucket's own `name` is the
one on the server, where GridFS keeps `<name>.files` and `<name>.chunks`.

A bucket is told from a collection by its shape, not by where it is passed,
so a definition in the wrong object is simply not found there: a
`buckets` object that holds none is refused.

What `defineMongo` refuses, each a [`WiringError`](../errors.md) with
`code: 'CONFIG'`:

- a bucket key a collection of the same database already holds — both would
  be `db.<key>`;
- two keys wired to the same bucket name;
- a `buckets` object with no bucket definition in it;
- `session` or `autoSync` in `bucketOptions`;
- `bucketOptions` on a database with no `buckets`.

A bucket key the driver's `Db` answers to — `watch`, `command`,
`collection`… — is refused by the types where the config is written, and by
`openMongo` against the live `Db`, with `code: 'COLLISION'`, exactly as a
collection key is. The types refuse the collision with a collection key too.

## Options

```ts
defineMongo({
	uri: process.env.MONGO_URI!,
	collections,
	buckets,
	bucketOptions: { hash: false },
});
```

`bucketOptions` applies to every bucket of that database. It takes
`@softistx/mongo/gridfs`'s `BucketOptions`, minus the two the wiring decides:

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `validate` | `'parse' \| 'off'` | `'parse'` | Check the metadata against the bucket's schema on every write. `'off'` sends it as it is — for a migration or a checked backfill |
| `coerce` | `boolean` | `true` | Read the strings that arrive from outside as the ids and dates the schema says |
| `hash` | `boolean` | `true` | Hash every upload as it streams and store the SHA-256: what `putOnce` compares and an `ETag` is built from |
| `session` | — | the Mongo's | Not an option here: `withSession` and `transaction` carry it |
| `autoSync` | — | the database's | Not an option here: the database's `autoSync`, beside `collections` |

`session` or `autoSync` in `bucketOptions` does not compile, and
`defineMongo` refuses it at run time as well. So is `bucketOptions` on a
database with no `buckets`: there is nothing for it to apply to.

## The scope

A bucket is an own property of the database scope, beside the collections:

```ts
Object.keys(mongo.db);           // ['users', 'posts', 'avatars', 'uploads']
mongo.db.avatars;                // TypedBucket<typeof avatars>
mongo.databases.main.avatars;    // the same, with several databases
```

It is built the first time it is read, and kept for the life of that Mongo —
`mongo.db.avatars === mongo.db.avatars`. A Mongo from `as`, `withSession` or a
transaction builds its own, since the session is part of the bucket.

A bucket has **no actor**: `@softistx/mongo/gridfs` stamps no `*By` field, so
`mongo.as(userId).db.avatars` is the same bucket as `mongo.db.avatars`, only
built again. Record who uploaded a file in its metadata if you need it.

## In a transaction

```ts
await mongo.transaction(async (tx) => {
	const user = await tx.db.users.create({ email: 'ada@example.com' });
	await tx.db.avatars.put(Bun.file('ada.png'), {
		metadata: { userId: user._id },
	});
	// Throw here, and neither the user nor the file — nor any of its
	// chunks — is left behind.
});
```

`tx.db.avatars` runs in the transaction's session, like every collection of
`tx`. That is possible because `@softistx/mongo/gridfs` writes the chunk
documents itself rather than through the driver's `GridFSBucket`, which takes
no session. The limits are MongoDB's:

- a transaction has a **60-second lifetime** by default
  (`transactionLifetimeLimitSeconds`), and every chunk it writes is held
  until it commits, so a large upload does not belong in one;
- **index creation is refused inside a transaction**, so
  `tx.db.avatars.syncIndexes()` in the body throws. Create the indexes at
  start-up with `syncBuckets()` — see below for why `autoSync` is not enough;
- the body may **run twice**: the driver retries it from the start on a
  transient error. The file the failed attempt wrote went with it, but a
  source that can be read only once — a request body's stream — is spent,
  and the second `put` or `putOnce` refuses it with a `TypeError`, so the
  transaction fails and commits nothing. Read it into bytes before the
  transaction, or pass a `Bun.file`, which is read afresh each time.

Two members of a bucket do not follow the transaction:

- `tx.db.avatars.raw` is the driver's own `GridFSBucket`, which **takes no
  session**: what it writes is outside the transaction, and stays when the
  transaction rolls back;
- `tx.db.avatars.withSession(other)` **replaces** the session: the bucket it
  gives back runs in `other`, not in the transaction.

### `autoSync` and the first upload in a transaction

With the database's `autoSync: true`, a bucket creates its indexes before its
first call — outside the session, since mongod would refuse them inside it.
When that first call is a `put` inside a transaction, those indexes create the
`<name>.chunks` collection **after the transaction's snapshot**, and the
commit fails — measured on mongod 8.2.6, `commitTransaction` answers 112,
"Collection namespace '….chunks' is already in use". The driver then **runs
the body a second time**, and that one commits.

That second run is harmless for bytes or a `Bun.file`, and the document the
first run wrote was rolled back with it. It is not harmless for a stream,
spent on the first run: `@softistx/mongo/gridfs` **refuses** it on the second,
before any chunk is written, and the transaction fails and commits nothing:

```
put on "uploads": this stream was already read, or is held by another reader, so it has nothing left to store. …
```

That is a `TypeError`, since it is a mistake in the call. It used to be
worse — measured, the second run read the stream as empty and stored a file
of **0 bytes, with no error**, beside the user it committed — and the
refusal is what replaced it.

So: **call `syncBuckets()` at start-up, before any transactional upload**.
With the indexes already there, the same transaction runs once. `autoSync`
is for tests and development, where nothing depends on the body running
once.

## Indexes: `syncBuckets()`

```ts
const reports = await mongo.syncBuckets();
// { default: { avatars: [ { collection: 'avatars.files', created: [ … ], existing: [] },
//                         { collection: 'avatars.chunks', created: ['files_id_1_n_1'], … } ],
//              uploads: [ … ] } }
```

A bucket needs four indexes, and **nothing creates them until something is
asked to** — without them, every read of a file scans the whole chunks
collection. `mongo.sync()` does **not** create them: it syncs collection
definitions, and a bucket is not one. Call `syncBuckets()` beside it, as a
deployment step:

```ts
await mongo.sync();
await mongo.syncBuckets();
```

It goes database by database, reporting each bucket under its key — a
database with no bucket reports `{}` — and the first database that throws
stops the rest. It runs outside the Mongo's session, since mongod refuses
`createIndexes` in a transaction. It takes no options: a bucket's index
creation has no `dryRun`. A second run creates nothing and reports all four
as `existing`.

For tests and development, the database's `autoSync: true` creates a
bucket's indexes before its first call instead, once per bucket and
database for the life of the process — with the
[transaction caveat above](#autosync-and-the-first-upload-in-a-transaction):
a first upload inside a transaction makes the driver run the body twice.

## Signatures

```ts
interface DatabaseConfig<C, B = object> {
	// … the collection keys, see Configuration
	buckets?: B;
	bucketOptions?: WiredBucketOptions;
}

type WiredBucketOptions = Omit<BucketOptions, 'session' | 'autoSync'>;

type BucketsOf<B> = {
	[K in keyof B as B[K] extends BucketDefinition ? K : never]: B[K];
};

type DbScope<C, B = Record<never, never>> = {
	readonly [K in keyof CollectionsOf<C>]: TypedCollection<CollectionsOf<C>[K]>;
} & {
	readonly [K in keyof BucketsOf<B>]: TypedBucket<BucketsOf<B>[K]>;
} & Db;

interface Mongo<C> {
	// …
	syncBuckets(): Promise<BucketSyncReport<C>>;
}

type BucketSyncReport<C> = {
	[N in DbName<C>]: { [K in keyof BucketsOf<BucketsIn<C, N>>]: BucketIndexReport[] };
};
```

`BucketsOf`, `BucketsIn`, `WiredBucketOptions`, `NoBucketCollision`,
`NoOwnedBucketOption`, `NoBucketsToOption` and `BucketSyncReport` are
exported from `@softistx/mongo`; `BucketDefinition`,
`BucketOptions`, `TypedBucket` and `BucketIndexReport` are
`@softistx/mongo/gridfs`'s.

## Next

- [The actor, sessions and transactions](actor-and-transactions.md) — what
  else a transaction's Mongo carries.
- [Syncing](sync.md) — the collections' deployment step, beside this one.
- [Troubleshooting](../../troubleshooting.md) — every refusal above, by its
  message.
