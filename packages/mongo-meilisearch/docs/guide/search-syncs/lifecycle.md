# The search syncs' lifecycle

One `syncIndexes`, one `reindexAll`, one `start`, one `close` for every sync the
[config](wiring.md) named — and one promise to watch while they run.

```ts
import { bindIndex } from '@softistx/meilisearch';
import { openMongo, defineMongo } from '@softistx/mongo';
import { createSearchSyncs } from '@softistx/mongo-meilisearch';
import * as collections from './models';                 // the defineCollections
import { meili } from './meili';                         // a Meilisearch client
import { articleIndex, authorIndex } from './search';    // the defineIndexes

const mongo = await openMongo(
	defineMongo({ uri: process.env.MONGO_URI!, collections }),
);

const search = createSearchSyncs(mongo, {
	articles: {
		index: bindIndex(meili, articleIndex),
		transform: (article) => ({ id: String(article._id), title: article.title }),
	},
	authors: {
		index: bindIndex(meili, authorIndex),
		transform: (author) => ({ id: String(author._id), name: author.name }),
	},
});

await search.syncIndexes();             // create every index, apply its settings
await search.reindexAll();              // fill every index
const running = await search.start();   // follow every collection
void running.failed.catch(() => process.exit(1)); // await it or catch it

// …

await running.close();                  // flush and stop every sync
await mongo.close();                      // the Mongo is still yours
```

## `syncs`

Each sync as `@softistx/mongo-meilisearch` built it, under the key the config
used — so anything `createSearchSyncs` does not wrap is still reachable:

```ts
search.syncs.articles.name;             // 'articles:articles'
await search.syncs.articles.reindex();  // just this one
const one = await search.syncs.authors.start();
```

## `state()`

Where each sync stands, under its key; `undefined` for one that never
reindexed:

```ts
await search.state();
// { articles: undefined, authors: undefined }

await search.reindexAll();
(await search.state()).articles?.reindexedAt; // a Date
```

## `syncIndexes(options?)`

Every index the config names brought in line with its definition — created
with its primary key when it is missing, and only the settings that differ
updated — one after another, each report under its key. It is
`@softistx/meilisearch`'s `syncIndex` per entry, so the options and the report
are that package's:

```ts
const reports = await search.syncIndexes();
// { articles: { uid: 'articles', created: true, changed: [ 'searchableAttributes' ], … },
//   authors:  { uid: 'authors', created: false, changed: [], … } }

await search.syncIndexes({ dryRun: true });        // what it would send, sends nothing
await search.syncIndexes({ wait: { timeout: 120_000 } }); // the SDK's WaitOptions, per task
```

Run it twice and the second run sends nothing. The first index that throws
stops the rest, and the indexes after it are not looked at: a
`SearchIndexError` from `@softistx/meilisearch` — `PRIMARY_KEY_MISMATCH` or
`TASK_FAILED` — or the SDK's own error for a Meilisearch that refused or is
not there. `dryRun` shows every **settings** difference at once, but not past
a primary-key mismatch: that one throws in a dry run too, since no setting
could make the index right.

It is a **deployment step**, like the Mongo's `sync()`, and it comes
first: `reindexAll` and `start` write documents, and an index a document write
creates gets the primary key but none of the definition's settings until a
sync runs — its filters and sorts are refused until then.

## `reindexAll()`

Every collection, one after another, each report under its key:

```ts
const reports = await search.reindexAll();
// { articles: { indexed: 1, skipped: 1, removed: 0 }, authors: { … } }
```

**The first that throws stops the rest, and the reports already collected go
with the rejection.** A reindex removes what a collection no longer gives, so
a half-finished run is not a state to keep going from: read the error, fix
it, run it again — a reindex that succeeded is idempotent.

It cannot run beside a follower: `@softistx/mongo-meilisearch` throws
`SearchSyncError` with the code `RUNNING` for a sync of the same object that
is already following, or whose name another process holds the lease on, and
`createSearchSyncs` passes it through.

Each reindex holds its sync's lease while it runs. One that finds the lease
taken over — the process stalled past `leaseMs`, or the lease was removed —
rejects with `LEASE_LOST`, having recorded nothing, and removed nothing unless
the lease went while the removal itself ran; the pages it already sent stay in
the index. `reindexAll()` passes that through, and stops there like any other
failure.

## `start()`

Starts every sync and resolves once they are **all** hearing changes:

```ts
const running = await search.start();
running.running.articles.ready;   // each RunningSearchSync is reachable
```

A sync that will not start closes the ones already started before the error
comes back, so a caller that catches it owns nothing:

```ts
try {
	await search.start();
} catch (error) {
	// Nothing is running: no sync to close, no leak.
}
```

A sync with nothing recorded reindexes as it starts, which on a real
collection is minutes — the syncs started before it are following changes
throughout, which is why a failure closes them rather than leaving them
behind.

Each sync takes the lease on its own name as it starts, so a second process
starting the same syncs is refused at the first name the other holds — a
`SearchSyncError` with the code `RUNNING`, naming the holder and when its
lease ends — and lets go of the names it had already taken:

```ts
import { SearchSyncError } from '@softistx/mongo-meilisearch';

try {
	await search.start();
} catch (error) {
	const held =
		error instanceof SearchSyncError &&
		(error.code === 'RUNNING' || error.code === 'LEASE_LOST');
	if (held) {
		// Another process follows these collections, or took one over while
		// this start reindexed: wait, and try again. On RUNNING,
		// `error.expiresAt` says until when that name's lease runs.
	} else throw error;
}
```

A `RUNNING` the lease refused carries its `holder` and its `expiresAt`, a
`Date` on MongoDB's clock, so a standby can wait exactly until that lease
lapses; the loop is in the [troubleshooting entry](../../troubleshooting.md#search-sync-articlesarticles-is-held-by--until--wait-for-it-to-close-or-for-its-lease-to-lapse-before-you-start-it).
Both are `undefined` on a `LEASE_LOST`, and on the refusal of syncs that are
already running in this process.

A lease lasts each entry's `leaseMs` (30 s) unrenewed, so a process that
died holds its names that long at most. `start()` itself rejects with
`LEASE_LOST` when a sync's first reindex finds its lease taken over, and
closes the syncs already started, as for any failure. A running sync whose
lease another process took over stops, and `failed` rejects with
`LEASE_LOST`. The lease
itself is the single sync's: see [Following changes](../following-changes.md).

## `failed`

| Member | Type | Effect |
| --- | --- | --- |
| `running` | `{ [K in keyof I]: RunningSearchSync }` | Each running sync, with its own `ready`, `closed` and `flush` |
| `failed` | `Promise<never>` | Rejects with the **first** sync that stops on an error. Never resolves |
| `flush()` | `Promise<void>` | Sends what every sync holds and records where each one is. Stops at the first that fails |
| `close()` | `Promise<void>` | Flushes, then stops every sync. Idempotent |

```ts
running.failed.catch((error: SearchSyncError) => {
	console.error({ sync: error.sync, code: error.code, cause: error.cause });
	process.exit(1); // let the supervisor restart the process
});
```

- **It must be taken.** A rejection nobody handles ends the process. `createSearchSyncs`
  already takes each sync's own `closed`, so `failed` is the only one left to
  you — handle it.
- **It never resolves.** A clean stop is not an event to wait for, so
  `await running.failed` after `close()` waits forever. It is for `catch`, or
  for racing against your own shutdown.
- **A dropped collection leaves it silent.** `@softistx/mongo-meilisearch` treats
  an invalidated stream as a clean stop — that sync's `closed` *resolves*
  with `'invalidated'` — and `createSearchSyncs` forwards failures only. Watch
  `running.running.articles.closed` when a drop has to be noticed.

## `flush()` and `close()`

```ts
await running.flush(); // every sync sends what it holds, and records it
await running.close(); // flushes, then stops; or `await using running = …`
```

`flush()` stops at the first sync that fails, like `reindexAll()`: the syncs
after it in the config are neither sent nor recorded, and re-read those
changes on the next start — safe, but not free.

`close()` does not share that: it closes each sync in turn and keeps going
past one that fails. It swallows the failure `failed` already carried — a
caller should not have to wrap `close` to hear the same thing twice — and
throws anything else, including a **second** sync that fell over after
`failed` had settled, and anything that goes wrong while closing. If more
than one throws, it reports the first.

`close()` is idempotent, and `RunningSearchSyncs` is `AsyncDisposable`.

## A worker process

The Mongo and the search syncs, started in order and closed in reverse:

```ts
import { openMongo } from '@softistx/mongo';
import { createSearchSyncs } from '@softistx/mongo-meilisearch';
import type { SearchSyncError } from '@softistx/mongo-meilisearch';
import { config } from './db';
import { searchConfig } from './search';

const mongo = await openMongo(config);
const search = createSearchSyncs(mongo, searchConfig(meili));

const running = await search.start();

const stop = async () => {
	await running.close(); // flushes and records where each sync is
	await mongo.close();     // the search syncs never close it
	process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

// The only promise left to handle: the first sync that falls over.
await running.failed.catch(async (error: SearchSyncError) => {
	console.error({ sync: error.sync, code: error.code, cause: error.cause });
	await running.close().catch(() => undefined);
	await mongo.close();
	process.exit(1);
});
```

A deployment step is the same two objects, without `start`:

```ts
await using mongo = await openMongo(config);
await mongo.sync();                                   // the collections
const search = createSearchSyncs(mongo, searchConfig(meili));
await search.syncIndexes();                         // the indexes
const reports = await search.reindexAll();
for (const [key, report] of Object.entries(reports)) {
	console.log(`${key}: ${report.indexed} indexed, ${report.removed} removed`);
}
```

## Signatures

```ts
interface SearchSyncs<S> {
	readonly syncs: ByKey<S, SearchSync>;
	state(): Promise<ByKey<S, SearchSyncState | undefined>>;
	syncIndexes(options?: SyncOptions): Promise<ByKey<S, SyncReport>>; // @softistx/meilisearch's
	reindexAll(): Promise<ByKey<S, ReindexReport>>;
	start(): Promise<RunningSearchSyncs<S>>;
}

interface RunningSearchSyncs<S> extends AsyncDisposable {
	readonly running: ByKey<S, RunningSearchSync>;
	readonly failed: Promise<never>;
	flush(): Promise<void>;
	close(): Promise<void>;
}

type ByKey<S, T> = { readonly [K in keyof S]: T };
```

`SearchSync`, `RunningSearchSync`, `SearchSyncState`, `ReindexReport` and
`SearchSyncError` are `@softistx/mongo-meilisearch`'s, unchanged.

## Next

- [Wiring it over a Mongo](wiring.md) — the config behind all of this.
- [Troubleshooting](../../troubleshooting.md) — the messages, with their fixes.
