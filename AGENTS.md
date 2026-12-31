# AGENTS.md

Instructions for any coding agent working in `data`.

## What this repository is

The `@softistx/*` packages for data access, all public on npmjs only (owner, 2026-11-19). They are published by `publish.yml`, and were `@nxgt/*` on the public npm registry until 2026-11-04, when
the owner approved the move; those npm versions are deprecated and get no
new release:

| package | what it is |
| --- | --- |
| `@softistx/backup` | encrypted, verifiable backups on Bun: `defineBackup({ name })` and `bindBackup(definition, { repositories, recipients, tmpDir })` with `create(source)`, `list`, `verify` and `restore(id, target, { identities, only })`. Each entry a source gives is compressed with zstd (Bun's `CompressionStream`) **then** encrypted with age (`age-encryption`, streaming, X25519 or hybrid post-quantum recipients) into one object; then the encrypted **catalog** (entry names and their plain SHA-256), then the clear **manifest**, written **last** — a backup exists once its manifest does. The manifest names no entry and pins every object's size and SHA-256, so `list`, `verify` without a key, and rotation need no secret; a restore stages each object in `tmpDir` and checks it against the manifest **before a byte is decrypted** — age authenticates each chunk, but anyone with a public key can write a whole valid age file — and the plain bytes against the catalog as they go, so a damaged entry fails its stream with `INTEGRITY` and `directoryTarget` lands nothing from it. Several repositories at once: each object goes to every repository still in the run, one that fails is left out from then on, and the manifest goes only where everything landed (`PARTIAL`, `NOT_STORED`, with per-repository `outcomes`). `localRepository` writes `<key>.partial-<random>`, syncs, renames, syncs the folder, and syncs each folder it had to create in its parent. `s3Repository({ client, prefix, name, partSize })` takes the caller's Bun `S3Client`, so credentials never reach it: up to 64 MiB an object goes in **one PUT from bytes** (atomic, and +67 MB RSS for 64 MiB), above that through `writer({ partSize })`, **one `slice(start, start + partSize).bytes()` at a time, each followed by `await writer.flush()`** (+80 MB for 256 MiB at 16 MiB parts) — `writer.write` only queues and returns a number. **Never `write(key, Bun.file(path))` (+700 MB for 256 MiB), nor the writer fed `Bun.file().stream()` chunks (+680 MB, flushed or not), nor `write(key, ReadableStream)`, which hung** (Bun 1.4.2, SeaweedFS, each measured in a fresh process: RSS never comes back down, so a second run in the same process measures nothing). A part S3 refuses is retried, then Bun aborts the upload and `end()` rejects; a **local** read that fails has no abort to call — `end(error)` completes the upload — so that object is deleted straight after, and for that moment a key no manifest names holds part of an object (the `put` contract says so). Every `put` reads the size back (`stat`) before it resolves: once, against a stopped server, `end()` resolved anyway. `get` reads the first chunk to tell a missing key (`NoSuchKey`) without a HEAD and its race; `list` follows `isTruncated` and refuses a truncated page with no token. Key checks are `src/repository/keys.ts`'s `isKeyPath`, shared by both repositories. `stage` cuts an object at the manifest's size (`expect`), so a repository is not trusted with how much it sends. **`create` takes a single-writer lock in every repository** (`src/lock/lock.ts`): `<backup>/locks/<id>.json`, written **before** listing the others, and given up if any other live lock is there — so two writers can both give up, never both go on, with no conditional write — **provided the store lists a key as soon as its `put` resolved** (a local folder, AWS S3, SeaweedFS measured by the S3 race spec; the `Repository` contract requires it). A lock is renewed every `lease`/3 (5 min by default); a writer checks `held()` before every put, so one whose lease ran out **starts** nothing more there (`LEASE_LOST` in that repository's outcome, the others go on) — a put already under way may still land after, so prune leaves backups with no manifest alone until `incompleteAfter`; **a lapsed lease stays lapsed and stops renewing**: a slow renewal landing after the end does not revive it (another writer may have found it stale and taken the lock). The holder's deadline is on `performance.now()`, so a wall clock stepped back cannot stretch it; the file's `expiresAt` is wall-clock ISO for the others. A lock held elsewhere is `LOCKED`. Another writer respects a lock until `expiresAt + lease` (clock skew), and a lock that does not parse is held. Readers take no lock. `list` skips a manifest gone between its listing and its read (`NOT_FOUND`), so a prune does not fail a concurrent listing. **`prune({ from, keep, dryRun, incompleteAfter, now })`** (`src/rotation/`) works one repository at a time, under the lock (`operation: 'prune'`; a dry run takes none): `plan` is pure — `last`, `hourly`/`daily`/`weekly` (ISO, UTC)/`monthly`/`yearly` keep the newest backup per period, `within`, `held` and *newer than now* always keep, and a kept backup keeps its `parent` transitively. A backup **newer than `now`** keeps only that reason and takes no place in `last`, the calendar or the floor (a fast creator clock must not push a real backup out). `maxTotalSize` drops the oldest kept, one at a time with parents recomputed after each, never the floor (`last`, or the newest — which `maxTotalSize` alone then keeps), a held one, a future one or a needed parent (`overSize` says when it could not). Each decision carries its reasons. A manifest is deleted **first**, then the rest under its id; the lease is checked before every delete (`LEASE_LOST`). A backup whose manifest does not read is never removed (`unreadable`). Ids with no manifest go once older than `incompleteAfter` (1 day, **≥ two leases**), measured from the id's time — the create's **start** — by the real clock, never `now`: so it must exceed the longest create plus two leases. An invalid `now` is refused (a NaN date would make `within` keep nothing). Legal holds are `<backup>/holds/<id>.json`, put by `hold(id)` in **every** repository holding the backup (or `from`; `NOT_FOUND` only when none does) and removed by `unhold` everywhere, each under that repository's lock — whose record says `operation: 'prune'`, so a 0.4 reader parses it and expires it after a crash; the call name (`hold`/`unhold`) is only in the message. `list` reports `held`. **Chains** (`src/chain/`): `create(source, { kind: 'incremental' | 'differential', identities, from })` picks, **under the lock**, the newest readable backup (a full one for a differential) **older than its own id** in `from` (by default the first repository still in the run; a named `from` whose lock failed rejects with that error — a base read without its lock could race a prune) — a manifest's `parent` must be older than its `id` (`readManifest` refuses otherwise, so a chain walk ends) — walks its **whole chain** there (`chainOf`: a missing ancestor rejects with `INTEGRITY`), **refuses a base encrypted to other recipients** (as a set: pointing to its objects would keep a removed key reading the new backup), reads its catalog (hence the key), and leaves out any other repository whose copy of the chain is not whole (`NOT_FOUND` or `INTEGRITY` outcome). Every catalog lists the backup's **whole view**: an unchanged entry points to the object where it already is (`in: <id>`, flattened to the backup that stored it, never a hop), so `restore` and `verify` read one backup's catalog and `locate` each object in its chain — no replay, no deletions to apply. Unchanged is a source `fingerprint` equal to the recorded one (not opened), else the same SHA-256 once sealed (the sealed file dropped). A source's `position` is kept in the catalog (encrypted) and handed back as `since.position`. `chainOf` turns a missing ancestor into `INTEGRITY`; `verify` without a key checks every object of every backup of the chain. The directory source's fingerprint is `size:mtimeNs:ctimeNs:ino` from `lstat` before the read — **none when either time is within 2 s of the read** (git's racy-clean rule: coarse clocks let a same-size write in the same tick keep the old times), and an entry no longer a regular file is skipped. `prune` keeps the parent of a manifest that does not read (its raw `parent`, best effort) through a held **stand-in** candidate that no rule counts; a **0.5 prune cannot**, so pruners upgrade before the first incremental. Errors from an ancestor's object name the ancestor (`openEntry`, shared by restore and verify). `localRepository.delete` removes the folders it empties up to its root, and `put` re-makes its folder when a racing delete removed it, up to five times (`raced`: an `ENOENT` anywhere on the way, or the folder gone — on macOS the copy fails `EINVAL`, not `ENOENT`; and asking only whether the folder is gone missed a race on CI's Linux, where another put had made it again before the check). `directorySource`/`directoryTarget` are the generic source and target: neither follows a symbolic link — the source skips one, to a file or a folder, and the target refuses an entry name that is absolute, holds an empty, `.` or `..` segment, or whose folder is already there as a link — and a target's `write` must read its stream to the end, or `restore` refuses it, since the plain digest is checked there. **Who wrote a backup** is proven by an Ed25519 signature over the manifest's exact bytes (`signing: { key }`, PEM; `manifest.sig`, put just before the manifest), checked against `trusted` — the signing key's public half by default — on the bytes, before they are parsed, with the signature read no further than 65 bytes; a failure is `SIGNATURE`. Without `signing` or `trusted` nothing is signed nor checked, and anyone who can write the repository can still write a whole consistent backup that restores — the recipients are in every manifest. Node's error for an unreadable key is dropped like age's. The signature binds a manifest's content, backup and id — a signed pair moved under another id is `INTEGRITY` — **not its freshness, nor the listing's completeness**: whoever can write the repository can still delete a backup, hide it, or put back an older one, each genuinely signed; that is Object Lock's job, later. A binding with `trusted` and no `signing` is a reader: its `create` is refused, since it could not read what it wrote. A manifest is read no further than 64 MiB (`MANIFEST_MAX_BYTES`, about half a million entries), and `create` refuses to write a larger one. Its one error is `BackupError` (`NOT_FOUND`, `INTEGRITY`, `DECRYPT`, `SIGNATURE`, `PARTIAL`, `NOT_STORED`, `LOCKED`, `LEASE_LOST`), whose message names the call, the definition and the repository and never a key, an entry name or a value — measured on age-encryption 0.3.1, age's own message for a bad identity quotes the whole secret key, so `decrypterFor` drops it rather than passing it as `cause`. Wiring refusals are bare `TypeError`s. **Append-only** (`s3Repository({ appendOnly, history })`, a versioned bucket with Object Lock): a lock that may not be deleted is overwritten as expired and `delete` only hides; `history` (signed `ListObjectVersions`/`GetObject` of `src/repository/s3-request.ts`, `redirect: 'manual'`, endpoint an origin) gives `listHidden` (`backups`, `altered`, `unreadable`) and `unhide` (`src/rotation/hidden/`). `unhide` never trusts a version's age: it takes a manifest that verifies and whose objects are found by SHA-256 among all versions, checks the whole chain before its first write, and, keys or not, refuses several differing manifests, incomplete ones counted (`AMBIGUOUS`, `manifests` chooses): the host usually holds the signing key. A listed version that does not read throws; without keys, differing signatures are left as they are (`signaturesLeft`). `overrideLocks` is the only way past another lock, off by default. Tried on MinIO only — not AWS S3 nor B2 |
| `@softistx/drizzle` | an SDK over Drizzle ORM: typed repositories (`createRepository`), offset and cursor pagination, `withTransaction`, `upsert` as one `INSERT … ON CONFLICT` on the `where`'s columns, optimistic locking on an integer `NOT NULL` `version` (`OptimisticLockError`), actor stamps from `as(actor)` or the `actor` option, its own errors with `toDataError`, and the `id()`, `timestamps()`, `softDelete()`, `version()`, `actors()` columns. PostgreSQL first |
| `@softistx/drizzle-meilisearch` | keeps a Meilisearch index in step with a PostgreSQL table: `createSearchSync` with a `transform` and a `toIndexId` typed by both sides, `reindexAll`, and one call per write — `indexRow`, `indexRows`, `removeRow`, `remove`, `removeMany`. Deliberately smaller than the Mongo bridge: PostgreSQL has no change feed a library could follow without owning the deployment, so there is no `start`, no resume point and nothing followed. Its one error is `SearchSyncError` |
| `@softistx/image` | avatar and photo uploads on Bun's own `Bun.Image`, with no required dependency (Bun 1.4.1 or later): magic-byte sniffing, a square crop read while the PNG inflates, two rows held (`Bun.Image` has no crop), WebP (lossy by default, or lossless) or PNG out, with every metadata stripped. `defineImageSet` (`process`, and `sizes`), `renderImage` (one picture of any ratio: an exact size, or `maxSide` / `fit: 'inside'` keeping the ratio and never enlarging, `format: 'same'`; every metadata block dropped at the container level, ICC included), `stripImage` (the picture at its own size, metadata dropped) and `ImageError` (codes `TOO_LARGE`, `UNSUPPORTED_TYPE`, `UNDECODABLE`, `TOO_SMALL`, `INVALID_CROP`, `INVALID_OPTIONS`) from the root; the subpath `@softistx/image/s3` holds `bindImageStore(set, bucket)`, over a `@softistx/s3` bucket whose key takes a `size` — `@softistx/s3` is an **optional peer** (`workspace:^`, plus a devDependency for the specs, which run on SeaweedFS), and the root entry never imports it. Objects are never public (no `acl` is sent, so the bucket is bound without a public default one); a failed put deletes only the keys it wrote; the recommended keys carry a fresh id per upload |
| `@softistx/meilisearch` | a typed Meilisearch index on the official SDK: `defineIndex<Doc>()({ uid, primaryKey, settings })`, which refuses a uid the server would refuse with a bare `TypeError` naming the shape, never the uid (0.6.0: 1 to 400 ASCII letters, digits, `-` and `_`, measured on v1.53.2 — one rule in `src/definition/uid.ts`, `isIndexUid`, shared by `defineIndex`, `bindIndex` for a hand-made definition, `rebuild`'s next uid, whose default `<uid>_next` needs a uid of at most 395, and `tenantToken`, whose own check still fires for an index not from `bindIndex` or whose `uid` was reassigned; the types refuse only a literal that is empty or holds a space, `*`, `.` or `/`), `syncIndex`/`syncIndexes` applying the settings idempotently, and `bindIndex` for typed documents and searches, with `rebuild` filling `<uid>_next` beside the live index and swapping it in atomically, `multiSearch` returning a tuple of results each typed by its own index, and `tenantToken` signing a token whose `searchRules` are keyed by the uids of the bound indexes it is given, over the SDK's `meilisearch/token` — failing closed: `expiresAt` and a rule per index (`null` for no filter) are required, in the types and at run time. Its one error is `SearchIndexError` |
| `@softistx/mongo` | a typed MongoDB collection from one Zod schema: `defineCollection` with its stamps and MongoDB's own collection options, `syncCollection`/`syncAll` applying the `$jsonSchema` validator, the collection options and the indexes idempotently, `getCollection` returning the driver's own `Collection` merged with pagination, soft delete, optimistic locking and audit stamps, `withTransaction`, `upsert` as one atomic pipeline update, an `_id` never written — `update`, `updateMany` and `upsert` refuse it in any patch, through any operator and even as `undefined`, with a bare `TypeError` naming the call and the collection before anything is sent or any hook runs, and the types leave it out (`FixedOnUpdate` includes `'_id'`) except a top-level `_id: undefined`, which `_id?: never` accepts without `exactOptionalPropertyTypes` and only the run time refuses; an upsert's insert may take it from the filter, which also makes it part of the match, and the driver's own `updateOne`, `findOneAndUpdate`, `replaceOne`, `bulkWrite` and `raw` are left as the driver wrote them — migrations in code under the `./migrations` subpath, and files under `./gridfs` — a bucket described once, typed metadata, `Range`-aware serving, and chunk documents written by the package itself so that a file write can run in a transaction, which the driver's GridFS cannot. A string that arrives from outside is converted from the **schema** — a 24-hex string to `ObjectId` where the schema says `objectId()`, a date string to `Date` where it says `z.date()`, in ids, filters and writes alike — unless `coerce: false`. Since 0.19.0 it holds **the wiring folded in from `@nxgt/mongo-kit`** (`src/wiring/`): `defineMongo` checking a configuration of one or several databases, and `openMongo` giving a `Mongo` whose `db` is the driver's `Db` with every collection typed on it — and every `./gridfs` bucket the config's `buckets` wires, beside them, in the session so a file write joins a transaction — plus the actor (`as`), `database` (another database of the same client, synchronously, with `options` / `optionsFor`), `withSession`, `transaction`, `sync`, `syncBuckets` (bucket indexes, which `sync` leaves alone), `ping` and `close`; `discoverCollections` reads definitions from a glob, for scripts (Bun only: `Bun.Glob`). Its errors are `DataError` and its subclasses, and, for the wiring alone, `WiringError` — a `TypeError` with a `code` (`CONFIG`, `COLLISION`, `NO_DATABASE`, `SEVERAL_DATABASES`, `TRANSACTION`, `DATABASE_NAME`, `DERIVED`, `DISCOVERY`: eight) |
| `@softistx/mongo-backup` | MongoDB for `@softistx/backup`: `mongoSource({ db, collections })` and `mongoTarget({ db, replace, tmpDir })`. A full backup reads every collection in **one snapshot session** pinned at once by a `distinct` on a collection no one has (a session takes the time of its first read, and only `distinct` returns `atClusterTime` in the reply body the driver reads). `listCollections` and `listIndexes` are not served at a cluster time, so they are read **before the pin and again after it**, and the pin is retaken until both agree (five times, then `CHANGING`): an index built during the backup would otherwise reach the metadata while the documents still break it, and a rename in the gap would lose a collection. Entries are `metadata/<name>` (options and indexes, canonical Extended JSON, `_id_` and `v`/`ns` left out) and `documents/<name>` (concatenated raw BSON, `find({ raw: true })`, so no number changes kind); views are metadata only, GridFS buckets are plain collections, `system.*` is never read, and a time-series collection is `UNSUPPORTED`. The position is the cluster time **just after** the snapshot's, so the next change stream replays nothing the snapshot holds, **and how the collections the chain follows differ from its full backup's** (`added`, `removed`): the full backup's are its `metadata/<name>` entries, which every catalog of the chain lists, so the position stays small — a full list once overflowed `@softistx/backup`'s 64 KiB position limit at about 2000 collections, *after* every entry was stored; a difference past 64 KiB is `UNSUPPORTED` (`fitting`). A chain follows its full backup's collections plus those created since that the filter takes, so a change to `collections` takes effect at the next full backup — a wider filter mid-chain would replay updates to documents never read. An incremental or differential re-yields the base's entries by their recorded fingerprints (never opened) and adds `changes/<n>` (n = the base's changes entries + 1): the database's change stream with `showExpandedEvents`, `fullDocument: 'whenAvailable'` and `promoteValues: false`, read from the position up to the operation time read when the backup started, stopping at the first later event, at an invalidation, or at the first empty read (measured: the first `tryNext` does return pending events) — and the position becomes the last event's resume token, or the stream's own when it caught up. An event on a collection not followed (a creation: not taken) is skipped **before** it is translated, a rename apart, so an update or a creation there that a change could not say never fails the backup. A rename records `dropTarget` (the event's `operationDescription.dropTarget`, the UUID it replaced); a cross-database rename reaches this database's stream as a `drop` on mongod 8.2. An update whose `disambiguatedPaths` is not empty (a field named with a dot or a number) is `UNSUPPORTED` unless the collection keeps post-images; a rename into the filtered collections is `UNSUPPORTED`, one out of them is a drop. **With `promoteValues: false` the server's error `code` arrives as a BSON `Int32`** — `serverCode` unwraps it; a check on `typeof code === 'number'` missed `HISTORY_LOST`. The target builds each collection under `nxgt-restore-<uuid>` with its options, fills it with `bypassDocumentValidation`, indexes it, and renames it into place only once its stream ended cleanly — the backup's checks run at the end — dropping the staging on any failure; a collection or view already there is `EXISTS` unless `replace`. A `changes/` entry is staged to a file in a `mkdtemp` folder of `tmpDir` (0700: it holds whole documents in the clear) and applied after its stream ended cleanly; a replayed rename passes `dropTarget: change.dropTarget || replace` and turns the server's 48 into `EXISTS`, so a target taken even a moment before is refused (a check first, then a rename, left a gap), in order, document changes as ordered bulk writes per collection. Its one error is `MongoBackupError` (`SNAPSHOT_TOO_OLD`, `CHANGING`, `HISTORY_LOST`, `UNSUPPORTED`, `EXISTS`, `MALFORMED`), whose message quotes no name, document or value; wiring refusals are bare `TypeError`s. **Driver errors pass through unchanged** — an E11000 during a restore quotes the key — on purpose: wrapping them would hide the server's own diagnosis, and the docs say so. **`mongoBackups`** is the entry point (0.3.0): one key file (`keygen` writes an age identity and an Ed25519 key, `0600`, `wx` — never over a file; `readKeyFile` refuses one others can read, `KEY_FILE`), `run` (full when none is younger than `fullEvery`, else incremental; `HISTORY_LOST` alone falls back to a full one, any other error is the run's; `verify` with the key, then `prune` with `DEFAULT_KEEP` unless `keep: false`), `restore` (`at` an id or a time; whole through `mongoTarget`, a part through `restoreCollections`), `drill` (`nxgt-drill-<uuid>`, counted, dropped). The key file is read once, lazily, and again after a failed read. The bin `nxgt-mongo-backup` is `src/cli.ts`, a second entry point. A target remembers the metadata it read, so it serves one restore. **`restoreCollections`** (granular restore, "restore as") never filters entries on the way in: a rename in the chain can carry a collection the selection names from one it does not, so it rebuilds the whole backup through `mongoTarget` in a scratch database (`nxgt-restore-<uuid>` on `db.client`, or a given one that must be empty — it is dropped in a `finally`), then picks by the names *at the end of the chain*. Whole collections move by a cross-database `renameCollection` (options and indexes kept; `dropTarget: replace`, 48 → `EXISTS`, after a pre-check so nothing moves when one name is taken), views are made again with `viewOn` mapped when their collection moves too; with `replace`, a view standing where a collection lands is dropped first (mongod renames over a collection, never over a view — it answers 48 even with `dropTarget`; `mongoTarget` drops one the same way, after building the collection apart, and both share `isView`); every key of an `as` record must name a collection restored, since a typo would land that collection under its own name, over the live one; `scratch` must share `db`'s client, as `$merge` names `db` on the scratch's server; `documents: { filter, existing }` is a `$merge` on `_id` (`replace` / `keepExisting`), the collection made first with the backup's options and indexes when absent, views passed over. Measured on mongod 8.2: a cross-database rename goes through a `tmpXXXXX.renameCollection` collection, so a whole restore into the database a chain follows *by a list* makes its next incremental `UNSUPPORTED` (pinned in `restore.spec.ts`). `existing` is required and `replace` is refused with `documents`, by the types (`test/types`) and at runtime |
| `@softistx/mongo-meilisearch` | keeps Meilisearch indexes in step with MongoDB collections. `createSearchSync` does one collection (`src/sync/`): a `transform` typed by both definitions, `reindex`, and `start`, which follows the collection's changes in batches from a resume point kept in MongoDB. Since 0.5.0 it holds **the search kit folded in from `@nxgt/mongo-search-kit`** (`src/syncs/`): `createSearchSyncs(mongo, config)` takes what `@softistx/mongo`'s `openMongo` returned and one entry per collection — an index and a transform, under the key the Mongo wires that collection under — and gives one `syncIndexes`, `reindexAll`, `start` and `close` for all of them. Each entry's sync is `createSearchSync`, unchanged. Its one error is `SearchSyncError`; `createSearchSyncs`'s refusals are bare `TypeError`s beginning `createSearchSyncs:` |
| `@softistx/postgres-backup` | PostgreSQL for `@softistx/backup`: `postgresBackups({ connection, repository, keyFile })` (`run`, `drill`, `restore({ into })`, `list`; full backups only) with its key file and bin `nxgt-postgres-backup`, `databaseExists` / `dropDatabase`, `postgresSource({ connection })`, `postgresTarget({ connection, template, mustCreate })` with `verify()` and `created`, and read-only `inspectServer` / `inspectDatabase`. `Bun.SQL` for queries, `pg_dump`/`pg_restore` of the server's major for data, one exported snapshot; PostgreSQL 15 to 19 |
| `@softistx/redis` | Redis on Bun's own `RedisClient`, with no third-party driver: `connectRedis`/`closeRedis` sharing one client per URI, `defineCache`/`bindCache` with the key built by a typed function and the value checked by its schema both ways, `defineRawCache`/`bindRawCache` for plain strings with a lifetime per call in **milliseconds** (`PX`) or none, `withLock` over `SET NX PX` released by a compare-and-delete script, and `defineChannel`/`publish`/`subscribe` typed the same way (`subscribe` and `channels.<key>.subscribe` share one `createRawSubscriber` connection per client, reference-counted in `channel/shared-subscriber.ts`: connection errors go to every subscription's `onConnectionError`, `signal` bounds the wait, `redis.close()` aborts a pending one with `CLOSED`) (and, for runtime-named channels with a codec of your own, `createRawSubscriber` — one shared, reconnecting subscriber connection, SUBSCRIBE counted per name — with `publishRaw`) — and, since 0.4.0, **the wiring folded in from `@nxgt/redis-kit`** (`src/wiring/`): `defineRedis` checking a configuration of one or several Redis instances, and `openRedis` opening the clients and giving `redis.cache.<key>` and `redis.channels.<key>` — every cache and channel typed under the key it is exported as, renamed under the instance's prefix, and since 0.6.0 `redis.limits.<key>` and `redis.idempotency.<key>` for the guards below, the same way — plus the subscriptions it tracks and closes, `lock`, `ping` and `close`. The wiring has no error of its own: its refusals are bare `TypeError`s (`defineRedis: …`, `openRedis: …`), and what a caller catches at run time is `RedisError`. Since 0.5.0 it also holds **the guards folded in from `@nxgt/redis-guard`**, exported from the root under their own names (`src/rate-limit/`, `src/idempotency/`, `src/scripts/`, `src/errors/guard-error.ts`): guards on Bun's own `RedisClient`, each step a single Lua script on the server: `defineRateLimit`/`bindRateLimit`, GCRA in **exact integers**, over one key holding `"<base> <ahead>"` — the latest server `TIME` in µs the bucket has seen (it only moves forward, so a clock that goes back never refills, and two servers whose clocks alternate cannot count one stretch twice — **while they are at most one full refill apart**: beyond that the stored `base` fails the parse, so alternating clocks allow a full burst at each switch and a single jump back allows one extra burst; the `PX` is counted from `now` plus how far `base` is ahead of it), and the TAT's offset beyond it in ticks of 1/limit µs, where one request is exactly `per × 1000` — timed by the server's clock and never the host's, with `consume`, `enforce`, `peek` and `reset`, a `cost` per call, and results as delays in milliseconds (`resetAfter`, `retryAfter`) rather than dates. A denial and a `peek` write nothing, and the key's `PX` ends when the bucket is full again. Scripts go through `src/scripts/run-script.ts`: `EVALSHA` by a SHA-1 computed once, `EVAL` on `NOSCRIPT`. **Since 0.8.0 every guard call takes a deadline**: `consume`, `enforce` and `peek` take `{ timeoutMs }` after the cost, and `run` takes it in its options, bounding each command it sends (`BEGIN` and each poll, `COMPLETE`, `RELEASE`) and never `work`, the polls' pauses or the renewals; `src/scripts/timeout.ts` races the command against a timer cleared in a `finally` and rejects with `GuardError` `TIMEOUT`, naming the definition. The command is **not withdrawn** — Bun's client cannot — so a timed-out `consume` may still count its cost, which the docs say; a `BEGIN` that fails is followed, not awaited, by a `RELEASE` under the run's token on the same connection, which Redis runs after it, so a key the late `BEGIN` took is given back (`timeout.spec.ts` in `rate-limit/` and `idempotency/` hold the server with `CLIENT PAUSE … WRITE` from a second client, and `PING` the first in `afterEach` so a late script never lands after the next `FLUSHALL`). Per call rather than per definition or per instance: the same limit is checked with different stakes at different call sites, and a wiring-level default would not reach a guard bound by hand. A `timeoutMs` that is not a whole number ≥ 1 is a bare `TypeError`, like `wait`'s. Their error is `GuardError`, its own class apart from `RedisError` (`RATE_LIMITED`, `COST`, and idempotency's `IN_PROGRESS`, `MISMATCH`, `INVALID`, `LEASE_LOST`), which names the definition and never the key, the params, a fingerprint or a value; a definition that could never work is a bare `TypeError`, including a `burst × per × 1000` above `Number.MAX_SAFE_INTEGER`, the one bound exactness needs. **Three float versions came before and each drifted**: a TAT in float µs near 1.8e15 cannot hold `cost × interval` exactly, and rounding it to nearest let 21 per 10 s with a burst of 1000 allow 1049 at one instant, rounding it up made a full burst unreachable at 3 per second with a burst of 2, and 7 per second under-reported `remaining`. Do not bring a float back into the state; `fixed-now.spec.ts` is what catches it. The earlier bound of 500 requests a millisecond went with the floats: in ticks every rate is exact. A stored value is used only if the script could have written it — two digit strings of at most 16 digits, each at most 2^53 − 1, `ahead` at most the tolerance, `base` at most a full refill ahead of `now` — and any other string reads as a full bucket (a key of another type fails with Redis's `WRONGTYPE`): an out-of-range value once made a division's estimate miss by more than one and its correction loop spin, holding the server BUSY. The corrections are now one bounded step each way, which is exact only under that precondition. **Idempotency** (`src/idempotency/`): `defineIdempotency`/`bindIdempotency` with `run(params, work, { fingerprint, wait })` and `forget`, over one hash per key in exactly two three-field shapes — running (`state`, a 32-hex `token`, `fp`; `PEXPIRE lease` ms) and done (`state`, `fp`, `value` as JSON; `EXPIRE ttl` s) — and four scripts: `BEGIN` takes the key or reports what holds it, checking the fingerprint (a SHA-256, or `''` for none) whether the holder is done or still running; `RENEW` is a compare-and-renew on the run's own token, touching only a running record that carries it; `COMPLETE` stores only under that token; `RELEASE` is a compare-and-delete on it. `BEGIN` trusts a record only if `run` could have written it — `HLEN` of 3 read first, so no loop — and anything else is `INVALID`, kept, with `work` not called: never a free key, which would repeat the side effect, and never `MISMATCH`, which would blame the client. A result is parsed (z.input → z.output), stored as JSON **and parsed back** before it is stored, so the first caller gets what every replay gets and a result that cannot replay is refused while the key can still be released; a stored result the schema now refuses is `INVALID`, not a miss. A thrown error is never stored: the key is released and the error passes through as the same object. **The lease is renewed** every third of it while `work` runs (`lease/heartbeat.ts`, `keepLease`, after `@softistx/mongo-meilisearch`'s): a renewal that finds the key gone or another run's marks the lease lost and stops the beat, and `run` then rejects with `LEASE_LOST` without calling `COMPLETE`; one that fails to reach Redis is tried again at the next beat; the timer is stopped in a `finally`, and a renewal in flight at the stop reports nothing. So `lease` bounds a **crashed** run's hold, `retryAfter` is when a running key lapses *unless renewed*, and `LEASE_LOST` means the key was taken — `forget`, or no renewal reached Redis for a whole lease, which a synchronous `work` blocking the event loop causes too. **`wait`** (`lease/wait.ts`) polls `BEGIN` again, 25 ms doubling to 250 ms and never past `retryAfter` or the deadline, until done (replay), free (run `work`) or spent (`IN_PROGRESS`); `MISMATCH` and `INVALID` end it at once; a `wait` that is not a safe integer ≥ 0 is a bare `TypeError` quoting no value. The host's clock only paces the sleeps and the deadline — every decision is `BEGIN`'s. `INVALID` messages carry zod's issue **codes** only: measured on zod 4.6.5, `unrecognized_keys` quotes the stray key and a `z.record`'s keys go into the path. **The queue** (`src/queue/`, since 0.9.0) is `defineQueue`/`bindQueue` over Lua scripts, with the leaves every folder shares at its root (keys, checks, payload and result encoding, durations, names, timers, round trips), which imports no subject folder at run time, and folders: `definition` (backoff, rate, groups, dedupe, `defineQueue`), `types` (type-only, so its two-way imports with `schedule` and `worker`, and the root's with it, run nothing), `binding` (the bound queue: `add` and the resolution of its options in `resolve-add.ts`, handles, its life), `inspect`, `worker` (its life; `job/` for what a claimed job goes through), `events`, `schedule` (cron, zones, next occurrence) and `scripts`, with `claim`, `groups` and `schedule` as subfolders of their own. A queue's keys are `queue:{<name>}:<part>` under the instance prefix (the braces keep them in one cluster slot), and **every write to them is a Lua script** run through `defineScript`/`runScript`; the one exception is the worker's `BLPOP` of a wake token. The scripts' rules: **trust only state they could have written** (anything else is refused or read as absent, never repaired), **every loop and every pop is capped**, and a reply reports a shape the caller decodes, never prose. **A settle is fenced by the token alone**, and the lease fences through it: a reclaim of a lapsed lease deletes the token in the same script, so a worker whose lease lapsed changes nothing, and **a group slot is freed only when `ZREM active` returns 1**, so it is never freed twice. **A closing worker starts no handler**: the jobs a claim already in flight took are given back by `RELEASE` (token-fenced, attempt and slot returned) rather than left to lapse. `groups:mode` is the marker the first script that takes `grouped` sets (`'0'`, or `'1:<concurrency>'`) and that every script adding or removing a member of `ready` or `active` checks before any write — ADD, CLAIM, COMPLETE, FAIL, CANCEL, REMOVE, RETRY, FIRE, RESUME and RELEASE; DEFER, SYNC, UPSERT and UNSCHEDULE are exempt, and the rest (RENEW, which only rescores a member already in `active`, PROGRESS, STEP_BEGIN, STEP_COMMIT, PAUSE, COUNTS, SCHEDULES) are outside the rule: a process whose definition disagrees gets `GROUPS_MISMATCH` instead of two views of one queue. `scripts/bench-queue.ts` (`bun run bench:queue`, after `bun run build`) is a local benchmark that never runs in CI; its numbers are in the queue guide's Benchmark section **Presence** (`src/presence/`, `definePresence`/`bindPresence`/`localPresence`, `redis.presence.<key>`): the members of a key, each with its own ttl and data, over two keys sharing a hash tag, `{<prefix>:<name>:<key>}:z` (sorted set, score = expiry in epoch ms) and `:h` (data as JSON); one Lua script per call (`JOIN`, `REFRESH`, `LEAVE`, `LIST`), each pruning the lapsed members first and ending by moving both keys' expiry to the latest member's, timed by the server's `TIME`. The definition carries `presence: true`, which keeps it apart from a cache (`isCache` excludes it, `CacheDefinition.presence?: never`). A set is bounded by its callers and `list` is O(n). `local.ts` is the in-process twin and shares the validation helpers of `bind-presence.ts`; ties on equal expiry sort by member in both. **Local twins** (no Redis, same definitions): `localChannels` for channels, `localPresence` for presence and, since 0.20.0, `localQueues({ queues })` (`src/queue/local/`: `state` and `engine` (one timer per queue, an injectable `now`), `run/` (a run, its steps, its settling), `bound/` (add, handle, admin calls), `worker`, `schedules`), a `{ queues, close() }` with the `BoundQueue` surface over memory — attempts, backoff, `JobError`, timeouts, steps, `id`/`debounce`/`throttle`, retention, static and runtime schedules (only while a worker is open) and the group `concurrency` cap; no `rateLimit`, no lease. A job still running after `close`'s grace follows the Redis reclaim rule (waiting, or `LeaseLapsed` on its last attempt). Two exports with one definition name are refused with wiring's `refuseClash`. Its specs step the clock (`test/local-queue.ts`), never sleep. |
| `@softistx/s3` | S3 on Bun's own `S3Client`, with no AWS SDK: `defineBucket` naming the bucket, the key-building function, the content types and the maximum size, and `bindBucket` giving `put`/`bytes`/`open` (a streamed read with `range`, its deadline covering the headers only)/`text`/`exists`/`stat`/`delete` (`put`, the last five and `list` take `{ timeoutMs }`, also a `bindBucket` default that bounds a whole `put`, an upload included: a call with a deadline is sent with `fetch` on a URL Bun signs — a `list` signs its own ListObjectsV2 GET, which Bun cannot presign — because Bun's S3 calls ignore an `AbortSignal` and give up only after 360 s; under a deadline a stream body is read into memory first, **except a stream given a `size`**: `put(params, stream, { size })` sends a `ReadableStream` or `AsyncIterable` as it is read, never held whole, whose call-level `timeoutMs` is an **idle** deadline (each wait for a chunk or the answer; the bucket's default does not apply) and with `size` checked against `maxSize` before sending and against the bytes sent; no answer is `S3Error` `TIMEOUT`, a stream that ends short or runs long `SIZE_MISMATCH`, and a source that throws or gives non-bytes `SOURCE_FAILED`, the codes raised after sending; a ranged `open` past the end is `RANGE_NOT_SATISFIABLE`, raised after sending too), a `list` in this repository's cursor shape, and `presignGet`/`presignPut`/`presignPost` from the same definition (`presignGet` and `presignPost` take a `contentDisposition`, a download name signed into the URL or pinned in the policy, and `put`'s is held to one printable-ASCII header value; `presignPut` takes none). The content type and the size are refused **before** the request goes out; `presignPost` signs an S3 POST policy itself (SigV4, `node:crypto` — Bun has no POST presigning), so the **service** holds a browser upload to a size range and a content type. Its error class for refusals is `S3Error`; it also throws a `TypeError` from `defineBucket` for a definition that could never work, from `bindBucket` for a `timeoutMs` default that is not whole milliseconds, and from `presignPost` (or a `list` under a deadline) when its secret is not Bun's, and a plain `Error` from `presignPost`, or a `list` under a deadline, when the URL Bun signed cannot be read. Its `@softistx/s3/testing` subpath is `startTestS3({ binary, cacheDir })`: a SeaweedFS on free ports with `createBucket`, `reset` and `stop`, and the `options` `bindBucket` takes; the `weed` binary comes from `binary`, `$WEED_BIN`, the cache or a download checked against a pinned SHA-256 per platform asset |
| `@softistx/scan` | a ClamAV client on Bun that streams: `createScanner({ host, port } or { path })` with `scan(body)`, `open()` (a session: `write`, `end`, `abort`), `ping` and `version`; a verdict is data (`clean`, `infected`, `unscannable` for `encrypted`, `limits` or `too-large`) and no verdict is a `ScanFailure` (`UNREACHABLE`, `TIMEOUT`, `PROTOCOL`, `ABORTED`), **never** `clean`. It is on `Bun.connect`, not `node:net`: `clamd` replies and closes while a body is still being sent, and `node:net` on Bun then loses the reply to the write error (and `send` yields between writes so the reply is read). `./testing` has `fakeScanner` and `eicar()`, assembled at run time: **no file may hold the whole EICAR string**. The real-server spec runs only with `SCAN_CLAMD=host:port` |

`examples/` holds applications, not packages: they are `private`, unscoped,
and the release scripts never see them — `publish.ts` and
`verify-artifacts.ts` (through `scripts/artifacts/packages.ts`) both glob
`packages/*/package.json`. They are workspace
members, so one `bun install` covers them and biome lints them, and the root
`typecheck` and `test` run theirs after the packages'. An example that no
longer compiles is a failure like any other: that is the whole point of
keeping them in the workspace.

| example | what it shows |
| --- | --- |
| `examples/hono-api` | a Hono API on `@softistx/mongo`'s wiring, its routes generated from an OpenAPI spec by `@softistx/openapi-codegen` (nxgt-http) and bound by `@softistx/openapi-hono`. Laid out **by module**, not by layer: `src/modules/users/` holds `users.model.ts`, `users.service.ts` and `users.route.ts`, and a module **exports** its own `Hono` as `router` rather than being handed one — `src/api.ts` is the shared registry, `tag` bounds each module to its own operations, `src/modules/index.ts` is the one list of what is mounted, `src/middlewares/` holds what every request goes through, and `app.ts` only assembles the two. A service is a **class whose constructor takes the `Mongo`** (`AppMongo`, read from the configuration), the middleware builds one per request on `mongo.as(actor)` and puts them on the context, so a handler never reaches the root `Mongo`. Its write methods take the **validated body** the spec declares (`NewUser`, `NewArticle`, `UserPatch`, `ArticlePatch`), not the stored document, so a field the API does not offer cannot reach a write from a handler — `test/types/routes.ts` pins that. The environment is parsed once with zod in `src/env.ts`, its names declared in a root `bun.d.ts`, and read nowhere else; `src/index.ts` serves with `Bun.serve` on the parsed port. A `PATCH` whose `updatedAt`/`updatedBy` are the collection's, a transaction across two collections, `sync()` as a deployment step, and a spec beside each file it measures: every module has both a service spec, with no HTTP at all, and a route spec over a mongod in memory, and `app.spec.ts` keeps only what is left — the middleware, and that the mounted modules serve the whole spec. **`POST /articles` is guarded by `@softistx/redis`** (by `workspace:^`), on a Redis the app is handed beside the `Mongo` (`buildApp(mongo, redis, options)`, `REDIS_URL` in `src/env.ts`), **wired, not bound by hand**: `src/redis.ts` is one `defineRedis` with `prefix: 'blog'` and the guards each module exports (`limits`, `idempotency`), `AppRedis` is `RedisOf` of it, and `src/index.ts` calls `openRedis`. `src/modules/articles/articles.guards.ts` defines a rate limit of five writes a minute and an idempotency of a day, **both keyed on the request's user** (the `actor` the services middleware puts on the context); `ArticleGuards` reads them off the opened Redis (`redis.limits.articleWrites`, `redis.idempotency.articleCreation`), once per app by `bindGuards` in `src/context.ts`, and `provideGuards` hands them out. `test/api.ts` opens the same wiring over the spec's server with `client` in place of `uri`, so the keys carry the prefix and the spec asks `keyFor` for them. The route consumes the limit first — `RateLimit-*` headers on every answer from there, 429 with `Retry-After` on a denial, so a denied write takes no key — then runs the write under an optional `Idempotency-Key` with the **raw body** (`c.req.text()`, which Hono kept from the validator's read) as the fingerprint and a `wait` of 2 s: replay with `Idempotent-Replayed: true`, `MISMATCH` 422, `IN_PROGRESS` 409 with `Retry-After`, and any other error, `GuardError` or not, left to Hono's 500. The stored result is the API document, checked by the spec's own `zArticle`, `.nullable()` so a 404 replays as a 404. `articles.guards.spec.ts` measures it over HTTP against a real Redis (`test/redis.ts`, started from `$REDIS_BIN`, `FLUSHDB` before each test). Its 409 holds the first request inside `ArticleService.write` with a `spyOn` gate; `afterEach` opens the last gate, waits for every write still in flight and calls `mock.restore()`, so a failed assertion leaves no request holding a key with its heartbeat running. The wait spec lets the first write go only once the repeat has sent a **second** script on the key (a spy on the client's `evalsha`) — a poll, which only a waiting repeat sends — so it measures the wait on a loaded machine too. Four mutations were measured, each failing exactly one test, the last also 3/3 on 2 CPUs beside four busy loops: a fingerprint of the parsed body (`JSON.stringify(await c.req.json())`) fails the 422 spec on its re-spaced body; every other `GuardError` code answered 409 fails the `INVALID` → 500 spec; `(error as GuardError).code` in place of `instanceof` fails the spec whose write throws a plain `Error` with `code: 'MISMATCH'`; and `wait: 0` fails the wait spec |
| `examples/mongo-backup-job` | a scheduled MongoDB backup in about twenty lines on `@softistx/mongo-backup`'s `mongoBackups` (`src/backups.ts`, `src/index.ts`): `run` hourly, `drill` daily, the environment naming the database, the repository folder and the key file. It once held the job written by hand — about 200 lines of `kindFor`, the `HISTORY_LOST` fallback, `verify`, `prune` and three secrets — which is what showed that logic belonged in the package. Its spec runs two runs and a drill against a memory replica set (`test/mongo.ts`, a seventh copy of the mongod pin) |
| `examples/queue-mails` | tenant mails through `@softistx/redis`'s queues: `src/mails.ts` defines the queue (schema and result, `groups: { concurrency: 2 }` per tenant, the nightly digest as a `schedules` cron in a time zone), `src/redis.ts` wires it with `defineRedis({ queues })`, and `src/producer.ts` and `src/worker.ts` are separate entry points. The handler's `send` step passes `job.key('send')` as the provider's idempotency key, `serve` closes on SIGTERM so no running job is lost, and `sendMail` is injected so the spec can observe it. No file needs more than a few lines of glue to use the queue. The spec runs against a real Redis from `$REDIS_BIN`, with a Redis client per test because a worker stores the schedules once per client |

It was started on 2026-09-15, on the tooling of `softistx/nxgt-http`: the
same build, artifact check, publish script, CI and conventions. When one of
them changes there for a reason that applies here, change it here too.

## Layering

Every package is **standalone**: it depends on no sibling, only on the
library it wraps, as a peer — except the bridges below, and one
devDependency used by specs only: `@softistx/backup` devDepends on `@softistx/s3` for
`@softistx/s3/testing` (no cycle, and nothing in backup's `dist/` imports s3), and
one optional sibling peer for one subpath, below (`@softistx/image/s3`). A package that would use a sibling declares it
by `workspace:^` and imports it by its published name, as in nxgt-http; there
is no tsconfig `paths` to a sibling and no relative import into one.

- `@softistx/scan` wraps no library: it speaks `clamd`'s protocol over Bun's
  sockets, so it has no peer but the types and depends on no sibling.
- `@softistx/drizzle` has `drizzle-orm` as a peer, `>=1.0.0-rc.4 <2`, and as a
  devDependency pinned exactly (`1.0.0-rc.4`): Drizzle 1.0 is a release
  candidate, and its types move between RCs. Raise both together, after
  reading the new `.d.ts`: 1.0 changed the relational queries, the column
  types and some imports from 0.x. `@electric-sql/pglite` is a
  devDependency: the specs run a real PostgreSQL in process, with no Docker.
- `@softistx/meilisearch` has `meilisearch`, the official SDK, as a peer,
  `>=0.62.0 <1`, and as a devDependency pinned exactly (`0.62.0`): a 0.x
  SDK may break its types in a minor. Raise both together, after reading its
  `indexes.d.ts` and `types/types.d.ts`, where `Settings` and `SearchParams`
  live, and `token.d.ts`: `tenantToken` imports `generateTenantToken` from
  the SDK's `meilisearch/token` subpath, which the peer range must keep. `src/token/rules.ts` copies a rule's keys by name — `filter` only, the one key of `TokenIndexRules` in 0.62.0 — so a new key there is refused until it is added.
  The SDK's errors reach the caller as they are — except inside a
  `REBUILD_FAILED`, which carries the one that stopped a rebuild as its
  `cause`; the package's only error of its own is `SearchIndexError`.
- **`@softistx/mongo/migrations` and `@softistx/mongo/gridfs` are subpaths** of
  `@softistx/mongo`, not packages: both reuse its coercion, its `withTransaction`
  and its errors, and version with it. `src/migrations/` and `src/gridfs/`
  import the rest of the package; nothing imports `src/migrations/`, and
  `src/gridfs/` is imported by `src/wiring/` alone, for the buckets
  `openMongo` wires. The root entry therefore reaches `src/gridfs/` through
  the wiring's types and values, but **exports no bucket name**: those stay on
  the subpath.
- **A dialect is a subpath**, not a package: `@softistx/drizzle/pg` today,
  `./mysql` and `./sqlite` later. What does not depend on a dialect, the
  errors, the cursor and the page shapes, is in `@softistx/drizzle` itself, and
  every dialect throws those same classes.
- `@softistx/mongo` has two peers, both required: `mongodb` `>=7.6.0 <9` and
  `zod` `>=4.6.5 <5`, pinned exactly as devDependencies (`8.0.0`, `4.6.7`).
  Zod is not an implementation detail there: the schema an application writes
  is the package's input, so the application's copy has to be the one the
  package parses with. Raise them together, with the root's and the
  examples' `zod` (same exact pin), after reading `mongodb.d.ts`,
  where `Filter`, `UpdateFilter` and `IndexDescription` live.
  `mongodb-memory-server-core` is a devDependency and depends on a driver 7 of
  its own, so the tree carries two: it only starts `mongod` and hands back a
  URI. **Nothing from it may reach the code under test** — driver 8 refuses a
  `bson` 7 value (`BSONVersionError`), and no `instanceof` survives two copies.
  The range covers two majors: what the package sends must be valid on both.
  `createIndexes` with the command options second, never `createIndex` with a
  session or a write concern there (driver 8 sends that parameter as part of
  the index, and driver 7.6 has no third one). The nightly "Oldest driver" job
  runs the three mongo packages on `7.6.0`.
- **`@softistx/mongo-meilisearch` holds the search over several collections**,
  folded in from `@nxgt/mongo-search-kit` (the last of the three kits) at
  0.5.0 because it was never useful without it. It sits in
  `packages/mongo-meilisearch/src/syncs/` and **imports the package's own
  modules by relative path, never `@softistx/mongo-meilisearch`**; its types
  `Mongo`, `CollectionsIn`, `CollectionsOf` and `DbName` come from
  `@softistx/mongo`, a peer the package already had.
- **`@softistx/mongo`'s wiring is part of the package**, as `@softistx/redis`'s is.
  It lived in `@nxgt/mongo-kit`, a package over `@softistx/mongo`, and was folded
  in at 0.19.0 because it was never useful without it. It sits in
  `packages/mongo/src/wiring/` and **imports the package's own modules by
  relative path, never `@softistx/mongo` or `@softistx/mongo/gridfs`**: those names
  resolve to `dist/` and would give a second copy of every class.
- **`@softistx/redis`'s wiring is not a kit any more: it is part of the package.**
  It lived in `@nxgt/redis-kit`, a package over `@softistx/redis`, and was folded
  in at 0.4.0 because it was never useful without it. It sits in
  `packages/redis/src/wiring/` and **imports the package's own modules by
  relative path, never `@softistx/redis`**: that name resolves to `dist/` and
  would give a second copy of every class. 
- **`@softistx/image/s3` is a subpath, and `@softistx/s3` its optional sibling
  peer**, modelled on `@softistx/redis/testing`'s `redis-memory-server` (see
  "The build"): `workspace:^` in `peerDependencies` with
  `peerDependenciesMeta.optional`, and the same range as a devDependency for
  the specs. npm has no dependency per subpath, so an optional peer is the only
  way an application that never imports `/s3` never installs it. The peer is
  **type-only at run time**: `src/s3/` imports `@softistx/s3` for types alone
  (`import type`), so the built subpath loads without it, and it holds no
  cycle (`@softistx/s3` knows nothing of `@softistx/image`). The root entry never
  imports `src/s3/`, and `verify:artifacts` installs optional peers on purpose
  and loads the subpath. This is the one place a package names a sibling as a
  peer outside the bridges. The bridge rule still applies: when `@softistx/s3` takes a minor, changesets gives `@softistx/image` a patch, republished with the new `workspace:^` range.
- **`@softistx/image/pdf` is a subpath with two optional third-party peers**
  (`pdfjs-dist` and `@napi-rs/canvas`, ranges in `peerDependencies`, both
  `peerDependenciesMeta.optional`, the same as devDependencies for the specs).
  **Owner decision, 2026-11-11: these two optional peers are accepted as an
  exception to "no image library in peers"**, only on this subpath. It is the
  one place an image-capable third-party library is accepted in
  this package, because `Bun.Image` cannot read a PDF: pdf.js draws a page on
  the canvas (prebuilt binaries, no system binary) and `Bun.Image` still
  encodes the result. Both are imported dynamically on first use (`src/pdf/peers.ts`; reading text
  imports `pdfjs-dist` alone),
  so the built subpath loads without them, the root entry and `/s3` never
  import `src/pdf/`, and an application that never calls it installs nothing
  more. `verify:artifacts` installs the optional peers and loads the subpath.
- **Two packages are bridges**, and both are the same shape.
  `@softistx/mongo-meilisearch` has `@softistx/mongo` and `@softistx/meilisearch` as
  required peers, by `workspace:^`, and as devDependencies, the same way;
  `mongodb` and `meilisearch` are peers with their siblings' ranges and pins.
  `@softistx/drizzle-meilisearch` is the same over `@softistx/drizzle` and
  `@softistx/meilisearch`, carrying `drizzle-orm` and `meilisearch`. No sibling
  knows either of them: a bridge between two packages is a third package,
  never an import from one into the other. `bun publish` turns `workspace:^`
  into `^<current version>`, and changesets gives a bridge a **patch** when a
  sibling it peers on takes a minor (measured with changesets 3.0.3), so it
  is republished with the new range.
- **Another database library is another package**, and each keeps its own
  errors, as every package here does.
- **`@softistx/backup` is standalone** (its only sibling is `@softistx/s3`, as a
  devDependency for its S3 spec through `@softistx/s3/testing`; its `dist/`
  imports nothing of it), **and `age-encryption` is a dependency, not a
  peer** (`~0.4.0`, BSD-3-Clause, Filippo Valsorda's typage): a caller never
  hands it an age object, only key strings, so there is no second copy whose
  classes could disagree — the reason the drivers here are peers does not
  apply. Its range is a tilde because a 0.x may break in a minor. The format
  is age's and zstd's on purpose: a backup opens without this package
  (`age -d` then `zstd -d`), and a format only this code reads would be a
  trap on the day it is needed. Bun-only, like `@softistx/redis` and `@softistx/s3`:
  zstd is Bun's `CompressionStream('zstd')`, hashing `Bun.CryptoHasher`. The
  sources for databases are separate packages, never an import into
  `@softistx/backup`.
- **`@softistx/mongo-backup` peers on `@softistx/backup` and `mongodb`, not on
  `@softistx/mongo`.** `@softistx/backup` is a required peer by `workspace:^` and a
  devDependency the same way; `mongodb` is a peer with
  `@softistx/mongo-meilisearch`'s range and pin. A backup takes a whole
  database from the driver's `Db` and needs nothing of a collection's schema,
  so an application on the plain driver can use it, and `@softistx/mongo` knows
  nothing of it. `age-encryption` is a dependency (`~0.4.0`, `@softistx/backup`'s
  range), not a peer: `mongoBackups` and `keygen` make and read an age
  identity, and a caller hands it only strings, so a second copy has no
  class to clash with. Neither `@softistx/backup` nor any other sibling knows it.
- **`@softistx/postgres-backup` peers on `@softistx/backup` alone.** Queries
  go through `Bun.SQL`, dumps and restores through PostgreSQL's own tools of the
  server's major: no driver dependency, and no SQL dump format of our own. Its one
  dependency is `age-encryption`, for the key file `keygen` writes. A
  child tool gets an environment built for it (`src/tools/env.ts`), never the
  host's, and its output reaches no error: it can quote rows.
- **The guards live in `@softistx/redis`; `@nxgt/redis-guard` is gone from the
  repository.** `defineRateLimit`, `bindRateLimit`, `defineIdempotency`,
  `bindIdempotency` and `GuardError` kept their names and messages when they
  were folded in (0.5.0; nothing was renamed, and none collided with a name the
  package already exported). `GuardError` is its own class with its own codes,
  not a `RedisError`: a caller who catches one does not catch the other. They
  take a bare `RedisClient` as `bindCache` does, **and `openRedis` wires them
  too, since 0.6.0**: `defineRedis({ limits, idempotency })` takes the modules
  that export them and `openRedis` gives `redis.limits.<key>` and
  `redis.idempotency.<key>`, typed from the configuration. The prefix is
  applied the way a cache's is — `underPrefix` in `wiring/scope.ts` copies the
  definition with the prefixed name — so `bindRateLimit` and `bindIdempotency`
  take no prefix option and the hand-bound API did not change; the wired key is
  `<prefix>:<name>:<key(params)>` and a hand-bound one has no prefix, so moving
  an application from one to the other restarts its counts and its stored
  results (documented as a trap). Every slot keeps only its own kind, as `caches`
  and `channels` always did, so one module can be passed to several slots (and
  `isCache` now requires no `lease`, so an idempotency is not wired as a cache).
  `checkNoClash` (`config/checks.ts`) refuses one name shared by a cache, a rate
  limit, an idempotency and a queue on one instance — the first three write `<name>:<key>` and a queue `queue:{<name>}:…`, and the names are one namespace —
  comparing names, at run time only; channels are checked among themselves. Its
  last version, 0.4.0, stays on npm as a deprecated re-export.

**There are no cycles and there must not be one**, devDependencies included.

## The build

Every package is built by the root `build.ts`, as `bun run ../../build.ts`:

- **JavaScript**, from `Bun.build` with `packages: 'external'` and
  `splitting: true`. A library never bundles its dependencies: a copy of
  `drizzle-orm` would give an app two `SQL` classes, and an `is()` that fails
  for one. Splitting puts what two entry points share in a chunk both
  import: without it, `@softistx/drizzle/pg` would throw its own copy of
  `NotFoundError`, which an `instanceof` against the one from
  `@softistx/drizzle` rejects.
- **Declarations**, from the same `Bun.build` with `dts: true`: one `.d.ts`
  per source file the entry points reach, type checked first against the
  package's `tsconfig.json`, their relative imports written with `.js`. No
  declaration maps. Specs and `test/` are reached by no entry point, so they
  get none. The type check and the emit are Bun's embedded TypeScript (7.1 in
  Bun 1.5.0), whatever `typescript` is installed, the Newest peers job
  included.

`dts: true` also writes experimental `.aot.ts` files, which `build.ts`
removes; `verify:artifacts` refuses a tarball holding one. Bun copies a
hand-written `.d.ts` only when the types import it, so `build.ts` copies every
one, and refuses one beside a `.ts` of the same name.

Entry points are declared under `nxgt.entrypoints`, and each one needs a
matching key in `exports` — except a `bin` target (`@softistx/mongo-backup`'s
`src/cli.ts`), which is run, not imported: it has no `exports` key, and
`verify:artifacts` runs it with `--help` instead.

- **`export * from '<external package>'` only in an entry point.** Below one,
  Bun emits a re-export of an undeclared variable, and the built file throws
  at import while `bun run build` exits 0.
- **A build that exits 0 is not evidence the artifact loads.**
  `bun run verify:artifacts` packs every package, installs the tarballs as a
  consumer does, imports every subpath in `exports`, runs every bin with
  `--help`, and rejects a manifest that would break an install: a `link:`,
  `file:` or unresolved `workspace:` in a field a consumer resolves, a
  **required** peer on no registry, a sibling range other than **exactly** the
  one its `workspace:` spec produces beside the sibling's version in the
  workspace (`workspace:^` → `^<version>`, `workspace:~` → `~<version>`,
  `workspace:*` → `<version>`), an exact pin on a sibling, or a package that is
  not MIT or ships no `LICENSE`. The sibling check is `siblings.ts`, which
  reads each source `package.json` for the spec, and it is exact rather than
  `Bun.semver.satisfies`: a lock stale within one minor packs `^0.19.0` beside
  0.19.1, which satisfies it and lets a consumer keep 0.19.0 (measured by
  setting `bun.lock`'s `@softistx/mongo` back to 0.19.0), and `satisfies` answers
  `true` for `garbage!!`, `latest` and `''`. A sibling written as a plain range
  still has to let in the version beside it. It fails
  a `files` entry the tarball holds nothing under, with
  `<package>: files lists <entry>, which the tarball does not hold` — npm
  skips such an entry without a word, and every package here lists `dist`
  and `docs`. It also fails a tarball that ships test code — a `*.spec.*`,
  a `*.test.*`, a snapshot, or a `<subject>.fixtures.*`, with
  `<package>: the tarball ships test code: <path>`. A plain `fixtures.*`
  passes: the dotted prefix is what marks the fixtures specs share. The build
  emits only what the entry points reach and no package holds any of those
  kinds today; this check is what holds that. A shipped `.aot.ts` fails the
  same way. It refuses a package whose `publishConfig` is not exactly
  `{ registry: "https://registry.npmjs.org", access: "public" }`, and one that
  is `private: true` (`accessProblems`): `scripts/publish.ts` runs `bun publish`,
  which never reads the changeset config's `access`, and a package left on
  npmjs's defaults would be published restricted. Every package is public on
  npmjs (owner, 2026-11-19), so the old `PUBLIC_PACKAGES` list and its
  private-sibling guard are gone: no package can be private, so none can depend
  on one.
  - Packages are published only by `publish.yml` (tag, release or dispatch;
    `bun run changeset:publish`, org secret `NPM_TOKEN`), to npmjs and
    nowhere else. `scripts/publish.ts` takes no flag. `release.yml` publishes
    nothing.
  And once the tarballs are installed, it reads
  every built import, the `.js` through Bun's own scanner and the `.d.ts`
  through `declarations.ts`, since a declaration file's imports are
  type-only and Bun's scanner drops those. It fails one that names a package
  the manifest does not declare in `dependencies`, `peerDependencies` or
  `optionalDependencies` (`<package>: dist/<file> imports "<specifier>"`):
  the install holds every sibling side by side, so an import of a sibling a
  package lists only as a devDependency, as every kit and bridge here lists
  its siblings for its specs, loads there and fails for a consumer who
  installs that package alone. Only literal specifiers are read. A bin's
  `#!` line is skipped first, since Bun's scanner refuses it as a syntax
  error (softistx/alxia#79). Then it reads each `.d.ts` import's types
  (`types.ts`, with `resolve-types.ts`): every package a built declaration
  file names must resolve types for a consumer, either its own or an
  `@types` package (`@scope/x` → `@types/scope__x`) in `dependencies`,
  `peerDependencies` or `optionalDependencies`, found in the install by
  Node's lookup (`<package>: dist/<file> imports "<specifier>", which ships
  no types, and @types/<name> is not declared`). Its own types are read for
  the import's subpath, close to how tsc under `bundler`, Bun's resolution,
  reads them, not by tsc itself: with `exports`, only that subpath's entry
  counts (the exact key, then the longest `*` pattern, the longer key at a
  tie), and in it only the conditions tsc matches there (`import`, `types`,
  `types@…` and `default`, in order, stopping at a `null`), never `node`,
  which only `node16` adds, nor `require` or `browser`. A target passes as
  a declaration file or TypeScript source that is there, or with a
  declaration file beside it (`.d.mts` beside `.mjs`). yargs 18 types
  `./browser` alone, so `yargs` itself fails. Without `exports`, `types`,
  `typings`, `main` or an `index.d.ts`, an extensionless path read as
  `<path>.d.ts` or `<path>/index.d.ts`; a `typesVersions` there counts as
  typed unresolved, since its ranges match the consumer's TypeScript.
  An
  `@types` left in `devDependencies` passes everything else, since the
  workspace installs it, and gives a consumer TS7016, or a silent `any`
  under `skipLibCheck`: nxgt-core's `@nxgt/shared` shipped that with
  `nodemailer` (softistx/nxgt-core#194). The runtime's own (`bun`, `bun:*`,
  Node's built-ins, `/// <reference types="node" />`) is exempt: every
  package here targets Bun and lists `@types/bun` as a devDependency only,
  as in all five repositories, so the consumer's own `@types/bun` or
  `@types/node` supplies them, and an `@types/node` dependency would pin one
  on every consumer. A package the install does not hold (an optional peer
  on no registry) is printed as `skip`, not failed. Like `imports.ts`, it
  reads `.d.ts` files only, not a `.d.mts` or `.d.cts` a build emits.
  Last, it emits the declarations of each package's
  `test/declarations/*.ts` against the install, under a
  consumer's strict settings with this repository's `@types/bun`
  (`emit.ts`): an exported value whose inferred type holds a type the entry
  does not export fails with TS2883 ("cannot be named without a reference
  to …"), and nowhere else: inside the workspace a package resolves to its
  own folder through a symlink, so tsc names the type by a relative path,
  even with the declaration build on. Each fixture is emitted twice, under
  `bundler` and under `nodenext` (beside a `{ "type": "module" }`
  `package.json`): without the `.js` on each relative import of the built
  declarations, `mongo`'s fails the second with TS2305. `image`'s fixture (`test/declarations/image.ts`) defines an image set and
  binds it to a bucket through `@softistx/image/s3`. `mongo`'s fixture (`test/declarations/mongo.ts`)
  covers the collections, a bucket, the config, a `Mongo` of one database and of two,
  `as`, `transaction` and `sync`; `redis`'s the rate limit,
  idempotency and queue, defined and bound to Bun's `RedisClient`. A builder whose
  type an app exports gets a case there. The folder is typechecked with its
  package and never built or shipped.
  `changeset:publish` runs it, so a release cannot skip it.
  `scripts/verify-artifacts.ts` only runs the stages in order and stops at
  the first that fails; each lives in `scripts/artifacts/`, one module per
  responsibility, with a spec beside each pure one: `packages.ts` reads the
  workspace, `tarball.ts` a tarball's entries, `manifest.ts` its dependency
  fields, `siblings.ts` its sibling ranges against the workspace's
  `workspace:` specs, `registry.ts` asks npm, then `stale.ts`, `install.ts`, `load.ts`,
  `classes.ts`, `imports.ts`, which `declarations.ts` serves, `types.ts`,
  which `resolve-types.ts` serves, and `emit.ts`. An unbuilt package
  stops at the first stage with
  `<package>: no dist/` and a hint to run `bun run build`: `stale.ts` checks
  the folder exists before scanning it, because `Bun.Glob().scan` throws
  `ENOENT` on a missing one (measured on bun 1.4.2).
- **CI stays light** (owner, 2026-11-05): a pull request runs ONE job, `CI`
  (`ci.yml`): Biome, build (every package, a few seconds), the selection,
  type checking, tests and `verify:artifacts`, then the changeset check. The
  selection is `scripts/affected.ts --since=origin/<base>` (spec beside it,
  base passed through `env`, never `${{ }}` inside a `run`): the members
  (packages and examples) holding a changed file, plus every member that needs
  one of them, transitively. A file outside `packages/` and `examples/` that can
  change any result (`bun.lock`, root manifests, tsconfigs, `biome.json`,
  `build.ts`, `.github/`, `scripts/`), or a path under them no
  member owns, selects every member; docs, changesets and root notes select
  none. Type checking and tests run the selected members only, in the order
  `waves()` gives, then `bun test ./scripts/`. Each server starts only when a
  selected member needs it, and `affected.ts --github-output` says which:
  `mongo` (a `mongodb-memory-server` in its `src` or `test`), `meilisearch`,
  `seaweedfs` and `redis` (its `test` script runs `scripts/meilisearch.ts`,
  `seaweedfs.ts` or `redis.ts`), and `packages`, the count of selected
  packages. The job restores each server's cache and builds the Redis only on
  its flag. `@softistx/drizzle` runs on PGlite: there is no PostgreSQL service
  and Docker is not needed. `verify:artifacts` runs in the job whenever a
  package is selected. The job's name stays `CI` (branch protection).
  The Bun install cache is keyed on `bun.lock` (`.github/actions/setup`).
  **`nightly.yml`** (07:23 UTC on `develop`, plus `workflow_dispatch`) takes
  what the pull request no longer runs: `Full` (every member's tests,
  `verify:artifacts`) and `Newest peers`. It has `permissions: contents: read`,
  and an `Alert` job that opens or updates one "Nightly run failed" issue on a
  scheduled red run and closes it on the next green one. **`Full` is the job
  that warms develop's caches for the pull requests**: nothing runs on a push
  to `develop`, and a cache a pull request writes is scoped to its own
  `refs/pull/<N>/merge`, so the Bun, mongod, Meilisearch, SeaweedFS and Redis
  caches `Full` saves are the ones a pull request restores. `Newest peers`
  installs outside the lock, so it only restores (`save-cache: 'false'` for
  Bun, `actions/cache/restore` for the servers) and never saves. A red nightly
  run is read, not required. A lock-bump or peer-range change that needs the
  matrix before its merge runs it on the branch: `gh workflow run nightly.yml
  --ref <branch>`.
- **Build before typecheck and tests.** CI builds first. `bun run build`,
  `typecheck` and `test` run the packages through `scripts/workspace.ts`,
  alxia's, which starts a package only once every sibling it names in any
  dependency field has finished, and the ones of one wave in parallel:
  `bun run --filter` started dependents beside their dependencies on a clean
  checkout in alxia. Three waves here (measured with `waves()`): the standalone packages
  (`@softistx/s3` among them), then the two bridges, `@softistx/backup` and
  `@softistx/image` (after `@softistx/s3`: the peer of its `/s3` subpath, and its
  specs), then `@softistx/mongo-backup` and `@softistx/postgres-backup` (after `@softistx/backup`). The examples run after them, with
  `--filter './examples/*'`.
- **The nightly "Newest peers" job tests the other end of every peer range.** The
  pull request job runs the lockfile: the exact version each package pins as a
  devDependency, the oldest its range accepts. `scripts/newest-peers.ts`,
  after alxia's, rewrites every manifest that installs a peer to the
  newest end of the range: the last alternative of an `a || b` range, as
  in alxia, or else the range itself — `mongodb` `>=7.6.0 <9`, `zod`
  `>=4.6.5 <5`, `meilisearch` `>=0.62.0 <1`, `drizzle-orm`
  `>=1.0.0-rc.4 <2`, `typescript` `^6.0.3 || ^7.0.0`. The job then deletes `bun.lock`,
  whose versions satisfy those ranges, installs, and builds, typechecks,
  tests and verifies the artifacts. Every manifest gets the same range: the
  packages', the examples' (including their `dependencies`) and the root's
  `devDependencies` and `overrides`. One range is one version in the tree,
  and two `mongodb`s would be two `ObjectId` classes. A peer that nobody
  installs fails the script, and so do two packages that disagree on a
  range. The job is informational, as alxia's is: an upstream release can
  turn it red with no change here, so read it, and do not make it a
  required check.
- **Floating promises are linted by Bun**, the one rule Biome has no
  equivalent of: `bun run lint:promises` (`bun lint` with every rule off but
  `@typescript-eslint/no-floating-promises`, which reads types), run by CI
  after the build, since a sibling's types come from its `dist/`, and by
  `bun run lint` beside `biome lint`. A deliberate fire-and-forget takes
  `void`. `**/test/types/**` is left out: those files are compiled and never
  run, and they call async methods only to assert on their types.
- **CI lints with the Biome `bun.lock` resolved**: `bunx biome ci`, the
  version `bun run check` runs locally, and the one `biome.json`'s `$schema`
  names. Not `biomejs/setup-biome` with `latest`, which linted
  CI with a newer Biome than anyone ran locally. Raising Biome is a lock bump
  that moves the `$schema` with it: 2.5.15 today, as alxia's. `biome.json`
  is alxia's too. Beyond the recommended rules it turns
  `noConfusingVoidType` off — a before hook returns
  `Awaitable<Args | undefined | void>`, the one shape that accepts a hook
  declared elsewhere and passed by name, measured, in `@softistx/mongo`'s
  `collection/hooks/types.ts` — `useLiteralKeys` off, since it would turn the
  bracket reads `noPropertyAccessFromIndexSignature` asks for back into dots,
  and `noBannedTypes` up to an error; the two `{}` that mean "adds no field"
  in `@softistx/mongo`'s `definition/stamps.ts` carry their own `biome-ignore`.
- **Every job has a `timeout-minutes`**, sized at two to three times the
  slowest run measured: 25 for CI (the worst case, every member with cold
  caches, measured at 7½ minutes on the laptop and put at 2.5 times that on the
  CPU-capped self-hosted runner), 30 for the nightly jobs
  (the whole workspace, which the old per-PR job ran in 6½ to 9¾ minutes over
  60 runs up to 2026-09-27), and 20 for the release, whose took 3 to 7. Past it a run is
  hung, and the six-hour default holds the runner for nothing; the weekly
  `owner packages versions` job has 5, as nxgt-janus's does. `ci.yml` has
  a `concurrency` group, nxgt-janus's: a pull request's new push cancels its
  run in progress. CI runs on pull requests only (owner's rule of
  2026-11-02), so the nightly `Full` job warms the caches. The release has no cancelling group, since a publish killed half-way
  is worse than one waited on.

- **`@softistx/redis/testing` is a subpath, and `redis-memory-server` its
  optional peer** (`>=0.17.1 <0.19`, `peerDependenciesMeta.optional`, the
  exact `0.18.2` as a devDependency; raise them together). npm has no
  dependency per subpath, so an optional peer is the only way an application
  that never imports `/testing` never installs a package that compiles
  Redis; `verify:artifacts` installs optional peers on purpose and loads the
  subpath. `src/testing/test-redis.ts` holds `startTestRedis`,
  `buildTestRedis` and `TEST_REDIS_VERSION`, **the one place the version is
  pinned**; `test/server.ts` is built on it (with the repository's
  `.cache/redis` as `downloadDir`) and re-exports the version as
  `REDIS_VERSION`. Nothing else in `src/` imports `src/testing/`, and the
  root entry loads without `redis-memory-server` (measured with the built
  `dist/` and the peer absent).
- **`@softistx/s3/testing` is a subpath, with no peer to declare.** SeaweedFS is
  a downloaded binary, not an npm package, and the subpath imports only
  `node:*`, `bun` and `fetch`. `src/testing/seaweedfs.ts` holds
  `TEST_SEAWEEDFS_VERSION`, **the one place the version is pinned**, with the
  SHA-256 of each platform asset (computed from the downloaded assets; raise
  both together) and `seaweedfsBinary`; `src/testing/test-s3.ts` holds
  `startTestS3`. `test/server.ts` and `scripts/seaweedfs.ts` are thin over
  them, with the repository's `.cache/seaweedfs` as `cacheDir`. Nothing else
  in `src/` imports `src/testing/` (`src/testing/entry.spec.ts` checks it).
  `@softistx/backup` devDepends on `@softistx/s3` (`workspace:^`) for its S3 spec, so
  it builds in a later wave; `@softistx/s3` depends on no sibling, so there is no
  cycle. `src/testing/reaper.ts` unrefs the child and kills it on exit,
  SIGINT and SIGTERM, so a forgotten `stop()` neither hangs nor orphans.
- **`@softistx/redis` has no client dependency at all.** `RedisClient` is Bun's
  own, which is what makes the package Bun-only and why it declares no driver
  peer — the one place in this repository where the "peers and pins move
  together" rule has nothing to pair. Its `zod` peer `>=4.6.5 <5` and its
  exact `4.6.5` pin move with `@softistx/mongo`'s, the root's and the examples'
  (`examples/hono-api`, `examples/queue-mails`): raise them together or the
  workspace holds two zods. Read Bun's `redis.d.ts` before using a command,
  not the Redis manual: the client covers a subset, and has no `multi`/`exec`.
- **The guards need no client dependency either**: `bindRateLimit` and
  `bindIdempotency` take Bun's `RedisClient` as `bindCache` does. The idempotent
  result is checked against the caller's schema both ways, so the caller's zod
  must be the one the package parses with; that was the reason `zod` became
  a required peer of the guards in `@nxgt/redis-guard` 0.2.0, and `@softistx/redis` already
  had it (`>=4.6.5 <5`, the exact `4.6.5` as a devDependency, raised with
  `@softistx/mongo`'s). What stands in for `multi`/`exec` is a
  script: `src/scripts/run-script.ts` sends `EVALSHA` and falls back to
  `EVAL` on `NOSCRIPT` — which Bun surfaces, measured on bun 1.4.2 against
  Redis 7.4.1, as an `Error` named `RedisError` whose `code` is the generic
  `ERR_REDIS_SERVER_ERROR` every server error carries, so the reply's own
  text (`NOSCRIPT No matching script. Please use EVAL.`) is the only thing to
  tell it by. (That `Error` is Bun's, not this package's `RedisError`.)

## TypeScript

`tsconfig.base.json` is alxia's: the owner chose one skeleton for alxia,
nxgt-http and nxgt-data on 2026-10-02, the strictest of the three. It is
strict past `strict` — `exactOptionalPropertyTypes`,
`noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`,
`noImplicitAny`, `noImplicitOverride`, `noImplicitReturns`,
`noUnusedLocals`, `noUnusedParameters`, `useDefineForClassFields` — and has
no `allowJs`, no decorators and no `strictPropertyInitialization: false`:
nothing here is JavaScript or uses a decorator. An application's own
tsconfig may hold any of these, so the published declarations must compile
under all of them; a package's `tsconfig.json` turns no check on or off.

`bun check` is the typechecker (Bun 1.5.0), for the packages, `scripts/` and
the examples: on each of them it gives `tsc`'s clean result, and on each
package and example the same planted error. `packages/mongo` alone keeps
`tsc`: `bun check` refuses assignments in `test/types` that `tsc` accepts,
and its `tsconfig.json` names the errors.

- **Always `bun check --no-script`.** The root and the examples have a `check`
  script (Biome), and a plain `bun check` runs that script instead: it exits
  0 over a type error.
- **It checks with Bun's own TypeScript (7.1), not the installed one.** The
  Newest peers job therefore still checks our code against the newest
  drizzle-orm, meilisearch, mongodb and zod types, but tries a newer
  `typescript` only in `packages/mongo` and in `verify:artifacts`, which runs
  the consumer's own `tsc` over the published declarations.

- **A key off an index signature is read with brackets**: `env['PORT']`,
  `document['_id']`, `options['withDeleted']`. That is what
  `noPropertyAccessFromIndexSignature` asks for, and why Biome's
  `useLiteralKeys` is off.
- **An option a caller is likely to hold as a maybe-missing value, and whose
  `undefined` the package treats as left out, is typed `?: T | undefined`**,
  so a caller under `exactOptionalPropertyTypes` can pass it as it is. So far:
  `page`, `pageSize`, `withDeleted`, `count`'s `limit`, `@softistx/mongo`'s `cursorScope`, a collection's and a bucket's `session`,
  `startAfter`, a file listing's `after`, a bucket's `contentType`, a
  presigned URL's `expiresIn`, `@softistx/s3`'s `timeoutMs`, `@softistx/redis`'s wiring `prefix` and raw cache `ttlMs`, `@softistx/meilisearch`'s
  `settings`, `dryRun` and `wait`, a patch's fields in `@softistx/mongo`, and the
  key in `@softistx/drizzle`'s patch, which is dropped. The other options are
  still `?: T`, stricter than the run time; widen one when it is met. One the
  run time refuses stays `?: never`, which that setting then refuses at
  compile time too: `@softistx/mongo`'s `_id`. A third party's options, the
  driver's or Bun's, are given only the keys that have a value
  (`session ? { session } : {}`), and `@softistx/mongo`'s README has that as a
  trap.
- **`useDefineForClassFields` is an emit setting, not a check**: `Bun.build`
  reads it, so a class field is defined as JavaScript defines it, an own
  property from construction, in declaration order. A field the constructor
  sets only sometimes is written `declare` — `GuardError.retryAfter` — or it
  would be there as `undefined` when it was not given.
- **What a type does without `exactOptionalPropertyTypes`**, as most
  consumers compile, is pinned apart: `packages/mongo/test/types/without-exact/`
  holds the `_id: undefined` gap, under a tsconfig of its own that turns the
  setting off, and the package's `typecheck` runs it after the strict one.
  It is the one place a flag is looser, and only for that pin.
- `scripts/tsconfig.json` relaxes two, as alxia's does:
  `noPropertyAccessFromIndexSignature` and `exactOptionalPropertyTypes`. The
  repository scripts read manifests and the environment, whose keys are
  open, and are copied from nxgt-http as they are.

## Tests

- **Specs run against PostgreSQL, not a mock**: PGlite, in memory, one per
  spec file (`test/db.ts`), emptied between tests. The DDL is plain SQL in
  `test/schema.ts`, next to the Drizzle tables, with named constraints the
  specs assert on. No drizzle-kit.
- **`@softistx/meilisearch`'s specs run against a real Meilisearch**, not a mock
  and not Docker: the official binary, from the GitHub releases of
  meilisearch/meilisearch, pinned in `scripts/meilisearch.ts`
  (`MEILISEARCH_VERSION`, v1.53.2 today). The script downloads it for the
  platform (linux amd64/aarch64, macOS Apple silicon) into the git-ignored
  `.cache/meilisearch/<version>/meilisearch`, and prints its path; the
  package's `test` script runs it first. `$MEILISEARCH_BIN` names another
  binary, for Intel macOS, which v1.53 no longer ships a community build
  for. The tenant token's refusals are the exception, with no server at all — `src/token/rules.spec.ts`, `rule-shape.spec.ts`, `uid.spec.ts` and `expiry.spec.ts`: nothing is sent, and a token is decoded rather than used — and so is `src/definition/define-index.spec.ts`, whose uid refusals send nothing; `bind-index.spec.ts` checks the server refuses each of those uids too. `test/server.ts` starts one server per spec file, on a free port,
  with a temporary `--db-path` and a master key, waits for `/health`, and
  kills it in `afterAll`; `reset` deletes every index between tests. CI
  caches `.cache/meilisearch`, keyed on the hash of the script, so raising
  the version there re-downloads.
- **`@softistx/mongo`'s specs run against a real mongod**, started by
  `mongodb-memory-server-core` as a **single-node replica set**: transactions
  need one, and a standalone mongod refuses to start one. The version is
  pinned in `test/server.ts` (`MONGOD_VERSION`, 9.0.8 today), and the binary
  is downloaded on the first start into the git-ignored `.cache/mongodb`,
  which CI caches keyed on the hash of that file. `-core` rather than
  `mongodb-memory-server`: the wrapper's `postinstall` downloads 120 MB during
  every `bun install`. On Arch and Manjaro the library falls back to the
  Ubuntu 22.04 build on its own; keep mongod at 6.0 or above, because the
  older fallback wants `libcrypto.so.1.1`, which a current distribution no
  longer ships.
- **`@softistx/mongo-backup`'s specs run against mongod alone**: its `test/`
  holds a copy of `@softistx/mongo`'s server (`mongo.ts`) and of
  `test/rejection.ts`, and `test/fixtures.ts` binds a local repository in a
  fresh folder with a fresh age key — `age-encryption` is a devDependency
  for that alone. The specs are `full`, `incremental`, `consistency` (the
  catalog bracket, renames, collections the changes create), `follow` (the
  collections a chain follows), `refusals`, `wiring` (options and malformed
  entries), `restore` and `restore-refusals` (`restoreCollections`, `chain` in `test/restore.ts`; a `Db` proxy whose listing
  sees nothing stands for a name taken between the check and the move),
  and with no server `format/format` and `source/followed`. A write *during* a backup is made by
  wrapping the source's `entries` (`during` in `consistency.spec.ts`); a
  lost history and a snapshot too old are a `failNext` on `aggregate` (286)
  and on `find` (239), since a fresh oplog is never truncated; the bracket's
  retries come from a `Db` proxy whose every listing creates a collection.
  `--timeout 30000` like the other mongod packages.
- **`@softistx/postgres-backup`'s server specs (`*.pg.spec.ts`) are opt-in**:
  `bun run test:servers` there, after a build, runs them in a throwaway Linux
  container holding PostgreSQL 15 to 19 and PostGIS (`test/Dockerfile`), with
  Docker on the host; `bun test`, and CI, skip them. Run them before changing
  anything a server or a tool answers.
- **`@softistx/mongo-meilisearch`'s specs run against both**: its `test/`
  holds a copy of each sibling's server (`mongo.ts`, `meilisearch.ts`), and
  `test/fixtures.ts` starts one of each per spec file, plus **one `Mongo`**
  (`openMongo` over `articles` and `authors`, as `servers.wired`) for
  `createSearchSyncs`. `beforeEach` drops both databases and then calls
  `servers.wired.sync()`: the drop takes the collections with it, and
  `autoSync` runs once per collection per process, so nothing would recreate
  them. Its specs are `create-search-sync` (the options and errors, no
  server), `reindex`, `follow` and `lease` — the last makes a second process
  by creating a second sync under the same name, and steals a lease by
  rewriting its holder — and `create-search-syncs` (`src/syncs/`), whose
  specs hold the rejections with `test/rejection.ts`, the copy the kit
  brought. Two of those are regression specs with no assertion of their own
  shape: one fails by **killing the run** if a sync's `closed` stops being
  taken as it starts, and one pins that `close()` still throws a second
  sync's failure once `failed` is spent. Its `test` script
  downloads Meilisearch first, as `@softistx/meilisearch`'s does, and passes
  `--timeout 30000`: Meilisearch takes about half a second to apply each
  write, measured, so a test that writes a few batches outlasts Bun's 5 s.
- **`@softistx/drizzle-meilisearch`'s specs run against both too**: PGlite in
  process (`test/db.ts`, with its own one-table `test/schema.ts`) and the
  third copy of the Meilisearch server (`test/meilisearch.ts`), one of each
  per spec file. Its specs are `create-search-sync` (the options and the
  refusals, no server at all — `createSearchSync` does no I/O, so a
  repository and an index that are only their shapes are enough), `reindex`
  and `write`. Same `--timeout 30000`, for the same reason.
- **`@softistx/mongo`'s wiring specs** (`src/wiring/`) use `test/wiring.ts`, which
  builds on the package's own `test/server.ts`: `useMongo` starts one mongod
  per spec file and closes the `Mongo`s a file opened (`track`) — `connectMongo`
  shares a client per URI, so one a test left open keeps the server alive.
  `close.spec.ts` is on its own for that reason — it measures what closing
  gives back, which only holds when nothing else holds the client.
  `test/wiring/models/` and `test/wiring/models-clash/` are the files
  `discoverCollections` globs.


- **`@softistx/redis`'s specs run against a real Redis**, one per spec file,
  emptied before each test. There is **nothing to download**: neither
  redis/redis nor valkey publishes a prebuilt binary, so `redis-memory-server`
  fetches the source and **compiles** it. What that costs is measured and
  written down in one place, `packages/redis/test/server.ts`; do not repeat
  the numbers here. That is why `scripts/redis.ts` exists and the package's `test` script runs it first,
  the way `@softistx/meilisearch`'s runs `scripts/meilisearch.ts`: that build does
  not belong inside a test's timeout. The script holds no logic of its own —
  `redisBinary` lives beside the server that starts it — and
  `scripts/redis.spec.ts` covers its `$REDIS_BIN` branch. The root `test` script runs it
  once **before** the parallel suites: the package and the example both start a Redis, and on a
  cold cache their builds into one directory broke each other on CI. `$REDIS_BIN` names a `redis-server` to
  use instead. CI caches `.cache/redis`, keyed on
  `packages/redis/src/testing/test-redis.ts` (the pinned version),
  `packages/redis/test/server.ts` and the script. `examples/hono-api` and
  `examples/queue-mails` start a Redis too, but carry **no copy**: their `test`
  script runs `scripts/redis.ts` and passes the path it prints as
  `$REDIS_BIN`, and their `test/redis.ts` only starts that binary (refusing to
  run without it), so they pin no `REDIS_VERSION`, have no cache path, and are
  not in the CI key. `@softistx/redis`'s `test/fixtures.ts` calls `closeRedis()` before stopping the server,
  because `connectRedis` shares a client per URI and a connection a test left
  open would outlive it.
  **`bun install` builds no Redis in CI**: `redis-memory-server` is on Bun's
  default trusted list, so its postinstall compiles the *latest* Redis into
  `node_modules/.cache` — a binary no spec runs, since `scripts/redis.ts`
  builds the pinned one into `.cache/redis`. The setup action sets
  `REDISMS_DISABLE_POSTINSTALL=1`, as nxgt-janus's does
  (softistx/nxgt-janus#91): the install step took 226 s without it on
  develop's last run before. Locally, `REDISMS_DISABLE_POSTINSTALL=1 bun
  install` saves the same minutes; a plain `bun install` still works.

- **The rate-limit and idempotency specs** (folded in from the former `@nxgt/redis-guard`)
  run against the same server as the rest, one per spec file, emptied before
  each test, through `useRedis` in `test/fixtures.ts`. They bind the server's
  own client and open no `connectRedis` one, so its `closeRedis()` has nothing
  of theirs to close; the two clients a spec opens with `useClients`, in the
  same file, stand for a second process's connection. Its specs are
  `define-rate-limit` (the refusals, no server), `rate-limit` (everything a
  bound limit answers), `concurrency` — 50 consumes at once over **two**
  `RedisClient`s allow exactly the burst; one client alone pipelines its
  commands in order, and would let a check that is not atomic pass — `clock`,
  which moves the host's clock a day either way with `setSystemTime` and
  expects the same answers, `fixed-now` — the script with `now` from ARGV
  (`GCRA_AT_ARGV`, which `src/index.ts` does not export), so a burst taken
  one request at a time at one instant must allow **exactly** the burst over
  thirteen awkward rates, and a refill lands on the exact microsecond —
  `rounding` — fractional intervals against real time: a whole burst from a
  full bucket, `remaining` against the decision over six rates, and the
  stored state draining by exactly `limit` ticks a microsecond — and
  `stored-state` — values the script could not have written read as a full
  bucket, within 100 ms and a 1 s test timeout, and a clock that moves back:
  two clocks a second apart, alternating, allow exactly the burst; a key of
  another type fails `consume` and `peek` with Redis's `WRONGTYPE`, and
  `reset` deletes it — and
  `scripts/run-script` (`SCRIPT FLUSH`, then the `EVAL` fallback).
  Idempotency has eight, in `src/idempotency/` and its `lease/`: `define-idempotency` (the
  refusals, no server), `idempotency` (the first run and the replay counted,
  `replayed`, defaults from the output schema on both, a thrown error
  released and passed through as the same object, a union failure replayed,
  `ttl` and `lease` read back through `TTL`/`PTTL`, `forget`, `INVALID` on
  write and on replay, and that no message carries the key, the fingerprint
  or the value), `fingerprint` (`MISMATCH` both ways, `''` against none, a
  `DataView` cut from a larger buffer hashing like the text), `in-progress`
  — over **two** `RedisClient`s, as `concurrency` is: `IN_PROGRESS` with a
  `retryAfter`, `MISMATCH` while the first still runs, twenty runs at once
  calling `work` exactly once — `stored-state`, a hash per way a record
  can be one `run` did not write, each `INVALID` with the record kept and
  `work` not called, plus `WRONGTYPE` — and in `lease/`: `heartbeat` (work
  three times its lease runs once, a repeat meanwhile `IN_PROGRESS` then
  the replay; the renewals stop after a success, a throw and `LEASE_LOST`,
  read from `INFO commandstats` staying still over six beats, with the done
  `TTL` or the key gone; a **process of its own**, `test/exit.ts`, spawned
  with `process.execPath`, that must exit by itself after all three — with
  a 3 s lease, so no beat fires during a 100 ms run and a timer left behind
  first fires after `client.close()`, fails, and is retried for ever; a
  renewal **cut off from Redis** and retried — the second client pauses
  writes (`CLIENT PAUSE 700 WRITE`) so the first beat's `RENEW` is held on
  the server, then `CLIENT KILL`s the run's connection, which fails that
  renewal with `Connection closed` (5/5 measured on bun 1.4.2, Redis
  7.4.1; Bun reconnects in about 50 ms and queues, so a renewal sent after
  the kill never fails), and the next beat must renew before the 1.5 s
  lease lapses; and synchronous work blocking the event loop past a 30 ms
  lease losing it — the one real lapse left), `lost` —
  the key taken mid-run by `forget`, by a foreign token a second client
  writes, or by a second client's `DEL` and run: `LEASE_LOST`, and the other
  holder's record and `PTTL` untouched, its result the one that replays, and
  a late failure unable to release it — and `wait` (a replay, a release
  followed by running `work`, a deadline spent, `MISMATCH` at once, and
  `MISMATCH`/`INVALID` found mid-wait; its refusals). Its deadline spec
  waits 400 ms: after pauses of 25, 50, 100 and 200 ms, 25 are left and the
  next pause would be 250, so a last sleep not capped at what is left ends
  near 625 ms where the capped one ends near 400; it bounds the wait below
  550 ms, and lets both runs settle before asserting, so a waiter still
  polling cannot take the next test's key. A lease that renews
  cannot be lost by waiting, so the lost-lease specs **take** the key
  rather than wait for a lapse. Three mutations were measured, each failing
  exactly one test: `COMPLETE` without its token check (the take-over spec),
  `BEGIN` comparing the fingerprint only once done (`MISMATCH` while
  running), and `RELEASE` without its token check (the late-failure spec).
  Six more with the heartbeat and `wait`, each measured over at least two
  full runs: `RENEW` without its token check fails two of `lost`'s (the
  foreign token's `PTTL`, and the take-over's), 2/2; `stop()` without its
  `clearInterval` fails four of `heartbeat`'s — the three commandstats
  specs and the process that no longer exits — 2/2; **never calling
  `stop()`** fails the exit spec 5/5, and one or two of the commandstats
  specs only sometimes (1, 1, 0, 2, 0 of them over five runs): a stray
  beat that finds the key done or gone clears its own timer, and may do it
  before the baseline is read — the exit spec is the one that pins it, and
  only since its lease became 3 s (with 30 ms it never failed, and the
  suite failed 2, 0, 2, 0 in review); a renewal that fails to reach Redis
  counted as lost fails exactly the cut-off spec, 5/5; `wait` ignoring its
  deadline once it is above 0 fails exactly the deadline spec, which races
  the waiter against 1.5 s so a wait that never ends fails that test alone,
  5/5; and the last sleep not capped at what is left of `wait` fails
  exactly the deadline spec (about 635 ms against 550), 5/5. The three
  `lease/` files took the package's suite from **2.2 s to 7.35-7.45 s**
  over three runs, nearly all of it their own waits — the cut-off spec
  1.7 s, the work three leases long 0.9 s — not the three extra servers.
  A fourth, found in review: returning the first parse rather than the
  parse-back from JSON passed all 47 tests then; the spec with
  `z.number().transform((n) => n + 1)`, not a fixed point, now fails on it
  (the first caller got 2, the replay 3). A script
  that never returns cannot be rescued inside a spec file: measured, the test
  fails on its timeout, a `SCRIPT KILL` from another connection does free
  Redis, but Bun kills the file's redis-server as a dangling process at that
  timeout, so every later test in the file fails too — read the first
  failure. Six mutations were measured: `now` sent from the host fails the clock spec (4
  where 3 was expected); a check split into a read and a separate write fails
  the race (25 to 35 allowed out of 50, not 5); the previous float-TAT script
  fails three of `fixed-now`'s four tests; without the
  `MAX_SAFE_INTEGER` check its spec in `define-rate-limit` fails; writing
  `base = now` again lets the alternating clocks allow 50, not 10; and
  without the tolerance check, with the correction loops unbounded, the
  stored-state spec times out at 1000 ms instead of hanging the run.
  Every rejection is held with `test/rejection.ts`, a copy of
  `@softistx/mongo`'s.

- **`@softistx/s3`'s specs — and `@softistx/backup`'s `s3.spec.ts` and
  `@softistx/image`'s `bind-image-store.spec.ts`, through `@softistx/s3/testing` — run against a real S3 API**, one SeaweedFS per spec
  file: `weed server -s3`, from the binary `scripts/seaweedfs.ts` downloads
  into `.cache/seaweedfs`. The server is `startTestS3` in
  `packages/s3/src/testing/`, which ships; the script is a thin wrapper over
  `seaweedfsBinary` there, and CI keys the cache on
  `packages/s3/src/testing/seaweedfs.ts` (the pinned version and hashes) and
  the script. A download is checked against the SHA-256 pinned per asset. **Not MinIO** — measured 2026-09-18, `dl.min.io`
  answers `410 Gone` and the project is archived, so nothing in any repository
  should plan around it. The one exception
  is opt-in: `packages/backup/src/repository/check/minio.spec.ts` runs
  `checkS3Bucket` against MinIO's enforced rights and locks, in Docker, only
  when `BACKUP_MINIO_IMAGE` names a local image holding `minio` and `mc`; CI
  skips it. SeaweedFS with admin keys creates a missing bucket on a write, so
  that check reads before it writes. Five things about SeaweedFS were measured here and
  every one of them is a line in `src/testing/weed.ts`: `-dir` must already exist,
  or it dies; 4.47 starts an **Iceberg** catalog on a fixed 8181 and a
  **Lance** namespace on a fixed 9101, either of which kills the process when
  a second spec file starts, so both are `=0`; each service listens **twice**,
  and its gRPC port defaults to its own `+10000`, so either name it —
  `-master.port.grpc` and the three others, which is what `spawnWeed` does
  (`src/testing/weed.ts`, ports from `src/testing/ports.ts`) — or keep that neighbour free; and each bucket is a *collection*
  needing a volume,
  which the production defaults (8 volumes of 30 GB) cannot allocate — hence
  `-master.volumeSizeLimitMB=64 -volume.max=100`. **Its log goes to a file,
  never a pipe**: SeaweedFS fills a 64 KB pipe buffer in under a minute, and a
  pipe nobody drains blocks the process writing to it. **It is stopped with
  `SIGKILL`**: measured on 4.47, `weed server` takes **20 s** to exit on
  SIGTERM *or* SIGINT — 20078 / 20024 ms and 20015 / 20102 ms over two runs
  each — and **11 ms** on SIGKILL. That is a fixed grace period, not a flush,
  and the directory it writes into is removed on the next line. It was the
  whole of the suite's local slowness: `packages/s3` ran in 24.9 / 29.9 /
  29.5 s and now runs in 5.2 / 4.9 / 4.9 s, and a default 5 s hook timeout
  used to report a phantom `(fail) (unnamed) [5000ms]` that named no test.
  `@softistx/meilisearch`'s server does **not** share the defect — measured, it
  stops in 8 ms on SIGTERM — so do not copy the signal across. `weed` also
  leaves a unix socket per port it bound (`/tmp` and `tmpdir()` both: up to
  sixteen paths), so `stop()` removes every one it knows. Its glog files
  (`weed.<host>.<user>.log.*`, `weed.INFO` links) went to `$TMPDIR` outside the
  server's directory and stayed there (measured: six files after one
  start and stop), so `spawnWeed` passes `-logdir=<the server's dir>`, a global
  flag that comes before `server`; `stop()` removes the directory with them.

- **The queue's specs** (`packages/redis/src/queue/`) run the scripts against
  the real server (`startTestRedis`, through `test/server.ts`).
  `scripts/stored-state.spec.ts` writes by hand the state a script must refuse
  and the groups fuzz (`scripts/groups/groups-fuzz.spec.ts`) replays a seeded
  random run (`FUZZ_SEED`, default 42; a failure replays with its seed), each
  step ending in `test/group-state.ts`'s invariants (`expectGroupState`).
  Round-trip budgets are pinned by counting commands from `INFO commandstats`
  (`inspect.spec.ts`, `worker/lifecycle.spec.ts`). A spec holds a handler or a
  worker with a gate (`gate()` in `test/fixtures.ts`, `deferred()` in `test/fake-worker.ts`), never a
  sleep.
- **Type tests** are `test/types/*.ts`, checked by the package's
  `typecheck` and never run. A call that must not compile
  carries `// @ts-expect-error`; if it compiles, the check fails on the unused
  directive. A type alias that only asserts (`Assert<Equals<…>>`) is
  exported, so `noUnusedLocals` does not count it as dead.

- **A spec that watches a promise reject takes the rejection where the
  promise is made**, not after the line that causes it. In that window
  nobody is waiting, Bun counts the rejection as unhandled, and the test
  fails with the very error it came to assert — a loaded CI runner fails
  where an idle laptop passes, which is exactly how this was found. Hold it
  with a plain `.then(onResolved, onRejected)` whose resolved arm throws
  (`rejection` in `packages/mongo/test/rejection.ts`, with `rejectionMessage`
  for a `toThrow`'s substring), and assert on `expect(await held)`. **Not**
  `expect(promise).rejects`, even awaited on the spot — two failures, both
  measured on bun 1.4.2:
  - held across an `await` and finished later, it never returns — the whole
    file runs out of time and the per-test timeout does not fire;
  - awaited at once on a promise still doing I/O, on a loaded machine, it
    leaves Bun no longer reading the test mongod's stdout. mongod logs each
    DDL there, and once the unread socket buffer fills, its logger blocks
    with the log lock held and the whole server stops answering: every hook
    after it times out at 5000 ms, and Bun then kills the mongod, which ends
    the file in a `(fail) (unnamed)`. That was the migration specs' CI
    flake — on 2 CPUs beside six busy loops they failed 12 runs out of 12,
    at 58–68 KB drained; with the helper, 0 out of 6, with ~150 KB drained.
    Every `@softistx/mongo` spec — the wiring's included, since the wiring
    was folded in — and every `@softistx/mongo-meilisearch` spec now holds its
    rejections this way; `grep -rn "\.rejects" packages/mongo/src
    packages/mongo-meilisearch/src` finds nothing. There, `follow.spec.ts`
    and `lease.spec.ts` hold them with their own file-local `rejection`,
    which also rethrows anything but a `SearchSyncError` and narrows the
    type, and `create-search-syncs.spec.ts` with the `test/rejection.ts`
    copy. The other packages' specs (`drizzle`, `drizzle-meilisearch`,
    `s3`) and
    `examples/hono-api` still use `.rejects` and are open to it;
    `grep -rn "\.rejects" packages/*/src packages/*/test examples/*/src`
    lists them, and should end up listing only the comments in the
    `rejection.ts` copies.

  A fixture that hands back something long-lived takes its `closed` at
  hand-over, the way `track()` does in
  `packages/mongo/src/collection/changes/subscription.spec.ts` and in
  `packages/mongo-meilisearch/test/fixtures.ts`.

## Releasing

Changesets, with independent versions. `bun changeset` describes a change.
Merging to `develop` opens a "Version packages" PR, and merging that PR
only bumps versions and publishes nothing (`release.yml` opens the Version PR
and never publishes). The release owner then tags from an up-to-date `develop`
(`bunx changeset tag && git push --follow-tags`), which runs `publish.yml`:
the one workflow that publishes every package, to npmjs.

- **A change under `packages/` needs a changeset.** CI runs
  `changeset:status`, except on `changeset-release/develop`. A change that
  reaches a consumer takes one naming the package; a change that cannot —
  a spec, a comment, anything the build does not emit and `files`
  does not ship — takes `bun changeset --empty`, which says in words why
  nothing is published. Measured on changesets 3.0.3: the gate is that *some*
  changeset was added on the branch, not that one names the changed package.
- **`bun publish`, not `changeset publish`.** `scripts/publish.ts` publishes in
  dependency order and skips versions already on the registry. It still
  writes the `git-tag` events of `$CHANGESETS_OUTPUT` for a manual run, which no
  workflow reads any more. An error on one package counts it as failed and the
  run goes on; a package whose dependency failed in the run is skipped and
  counted as failed.
- **A transient npmjs failure is retried** (#460): "Failed to save packument", a
  5xx or 429 status, or a dropped or refused connection (Node and Bun error
  names) gets 3 attempts in all (waits of 10 s and 30 s,
  `scripts/publish/retry.ts`). Before each retry the registry is asked
  again (once more after the last attempt), so a publish that landed counts as
  published. A 401, 403, 404 or 409 is never retried, whatever digits a
  version or a file count adds.
- **A version another run sent first is a skip.** Several tag runs of one
  commit can publish a version before npm lists it. The E409 "previously
  staged version" answer and the 403 "You cannot publish over the previously
  published versions" one count as up to date (`publishVerdict`, no tag). The
  wording is required: a 403 for a missing right still fails.
- **One registry: public npmjs** (owner, 2026-11-19). Every package installs
  with a plain `bun add`: no `bunfig.toml`, no `.npmrc`, no token, and this
  repository has no `bunfig.toml` any more. `publish.yml` publishes with the org
  secret `NPM_TOKEN` and holds no other token (`release.yml`, `ci.yml` and
  `nightly.yml` need none). Nothing is published to npm.softistx.com or to
  GitHub Packages, and an app sets no `@softistx` scope in its `bunfig.toml`.
- **One tarball per package** (#444): `scripts/publish.ts` runs `bun pm pack` once
  into a temp directory and `bun publish <tarball> --registry=<url>` sends that
  file, then deletes it.
  Two packs of one version differ in mtimes and file order, hence in sha512,
  which broke lockfiles while a version lived on two registries. After a
  publish the script compares the tarball's sha512 with npmjs's
  `dist.integrity`: a difference is a warning, never a failure. A version
  already on npmjs is not packed, and a version another run sent first is not
  compared (its pack differs by mtime). `isPublished` reads the package
  document and skips the version: a 404 means not published, a 401 or 403
  throws. The throwaway bunfig reads `NPM_TOKEN` from the environment, nothing
  on disk. No npm environment; `release.yml` holds no publish token.
- **Workflows run on the org variable's runner**:
  `${{ fromJSON(vars.CI_RUNNER_LIBS || '"ubuntu-latest"') }}`, JSON, quotes
  included, `ubuntu-latest` when unset. The jobs start their own servers (a
  Meilisearch, a SeaweedFS, a Redis and a mongod binary, cached and downloaded
  by the specs), so they need nothing from the runner, and the setup action
  installs Node 24 because the self-hosted runners carry Node 18.
- **After the first publish**, check
  `npm view @softistx/<name> dist.integrity` answers for each of the ten
  packages and that it is public (`npm access get status @softistx/<name>`).
- **The release PR needs the repository's switch.** Settings → Actions →
  General → Workflow permissions: *Read and write*, plus *Allow GitHub Actions
  to create and approve pull requests*. To check it:
  `gh api /repos/softistx/data/actions/permissions/workflow`.
- **Siblings are depended on by `workspace:^`, never `workspace:*`.** What
  `workspace:^` becomes in a published manifest is read from **`bun.lock`**,
  not from the sibling's `package.json` — measured: `@softistx/mongo-meilisearch`
  0.1.0 went out with a peer on `@softistx/mongo` `^0.10.0` while the workspace
  held 0.11.0, because `changeset version` bumps manifests and leaves the
  lockfile alone. `changeset:version` therefore ends with
  `bun install --lockfile-only`, and a stale `bun.lock` in a release is a bug,
  not noise: `verify:artifacts` refuses any packed sibling range other than
  the one the spec produces, so a release cannot carry one.
- **A new `@softistx/*` or `@nxgt/*` release is found by a schedule, not by memory.** The
  packages from outside this repository are `examples/hono-api`'s
  `@softistx/openapi-codegen` and `@softistx/openapi-hono`, from nxgt-http, and the
  example's specs run only the versions `bun.lock` holds. `bun run
  nxgt:outdated` (`scripts/check-nxgt-versions.ts`, spec'd beside it) lists
  every `@softistx/*` or `@nxgt/*` devDependency of a workspace — `packages/*` and
  `examples/*`, whose globs must be `<folder>/*` or it exits 2 — that is not
  a sibling and whose locked version is behind npm's `latest`; a private
  workspace's `dependencies` count as devDependencies, since nobody installs
  it. Exit 0 when all are current, 1 when something is behind, 2
  when the registry did not answer, which is never read as "current". The
  `owner packages versions` workflow runs it every Monday and on `workflow_dispatch`;
  something behind opens the issue *@softistx/\* and @nxgt/\* devDependencies behind npm
  latest*, or updates the one open, and fails the run, and a later run with
  nothing behind closes it. The bump is a pull request like any other: the
  devDependency and `bun.lock` in one commit, and the example's `typecheck`
  and `test` run. A bump confined to `examples/` needs no changeset — the
  example is private and `changeset status` passes without one. Not
  Dependabot: its Bun updater reads `bun.lock` up to `lockfileVersion` 1,
  and this one, from Bun 1.4.2, is 2.
- **`typescript` is a peer, `^6.0.3 || ^7.0.0`, in every package**, as in nxgt-core
  and nxgt-http; do not raise it in one package alone.
- **Every package is published, public, to npmjs** and only there (owner,
  2026-11-19). Never `private: true`.
- **Every package is MIT**, `"license": "MIT"`, with `LICENSE` in its `files`
  and a copy of the root `LICENSE` in its directory. A new package copies it.

## Deliberate duplication: do not "clean this up"

| Kept twice | Why |
| --- | --- |
| `LICENSE`, at the root and in each `packages/*/` | npm ships only the `LICENSE` in the package's own directory. `verify:artifacts` fails a tarball without one. Change them all together |
| `build.ts`, `scripts/`, `.github/`, `biome.json` | copied from nxgt-http, not shared: each repository releases on its own. Change every copy the reason applies to. `publish.yml` and `scripts/publish/` (targets, registry, retry, tarball, per-package, run) are this copy's own: every package to npmjs only, `publish.ts` takes no flag, and `publish.yml` is the only workflow that publishes. `verify-artifacts.ts` is split into `scripts/artifacts/`, module for module, in all six copies — nxgt-janus first, then here (#135), in nxgt-http (softistx/nxgt-http#53), in nxgt-core (softistx/nxgt-core#152, with a `browser.ts` of its own), in nxgt-telemetry and in nxgt-di — to keep each file under 250 lines. A check added to one copy belongs in the others. All six hold the same three: the test-code check, the guard in `newestMtime` (an unbuilt package reports `no dist/` rather than crashing on `ENOENT`), and `missingFiles`, whose spec holds that a `files` entry `dis` is not covered by `dist/`. This copy, alxia's and bumail's hold two more, which alxia took from bumail (softistx/alxia#32) and this copy from alxia: `imports.ts` with `declarations.ts`, the undeclared-import check, and `accessProblems` in `manifest.ts`. nxgt-janus (softistx/nxgt-janus#191), nxgt-core (softistx/nxgt-core#189) and nxgt-telemetry (softistx/nxgt-telemetry#22) hold `imports.ts`, `declarations.ts` and their specs as byte copies of this copy's; nxgt-http (softistx/nxgt-http#97, then #113) and nxgt-di hold them too; this copy has nxgt-http's `scanFailure` (a file Bun's scanner cannot read is reported by name, not thrown) and its `#!` strip `/^#![^\n]*/`. `types.ts`, `resolve-types.ts` and their specs, the check that each `.d.ts` import's types reach a consumer, are byte copies in nxgt-janus (#194), nxgt-core (#204), nxgt-http (#115), nxgt-telemetry (#25) and nxgt-di (#11), with this copy's `imports.ts`, which exports `RUNTIME_FIELDS` and `isRuntime` for it, and a `typesReachConsumer` stage after `importsDeclared` in `verify-artifacts.ts`; in a scratch copy of nxgt-core it fails `@nxgt/shared` once `@types/nodemailer` is a devDependency again. `emit.ts`, the declaration-emit check over `test/declarations/`, and the bin's `#!` skip in `imports.ts` come from alxia (softistx/alxia#87 and #79); This copy's `emit.ts` takes the tsc run as a parameter and has `emit.spec.ts`, and compiles with Bun's types where alxia's #87 had `types: []`; alxia's copy takes all of it back in softistx/alxia#94, and nxgt-http (softistx/nxgt-http#98), nxgt-janus (softistx/nxgt-janus#186) and nxgt-core (softistx/nxgt-core#173) carry the same `emit.ts`; `emit.spec.ts` differs in nxgt-janus, nxgt-core and nxgt-http. `scripts/workspace.ts` and `scripts/newest-peers.ts`, with their specs and the "Newest peers" job in `ci.yml`, are alxia's (and bumail has them too). This copy of `newest-peers.ts` differs in three ways: a single range counts as its own newest end, and an `a || b` range (`typescript`) counts as its last alternative; it also rewrites the examples' manifests and every `dependencies`/`devDependencies` entry that installs a peer, so the kits' and the example's `zod` and `mongodb` follow the peers; and the job deletes `bun.lock` before installing. `workspace.ts` is unchanged except for its comment, and it runs `packages/*` only. Measured with `shasum` on origin/develop, 2026-10-06: 13 of the 26 files are identical in all six repositories (`declarations`, `imports`, `resolve-types`, `siblings`, `types` and their specs, plus `emit.ts`, `load.ts`, `registry.ts`); nxgt-telemetry and nxgt-di are identical to this copy in every file but `install.ts` (nxgt-di's own); `packages.ts` is identical in nxgt-janus too. Where they still differ: `classes`, `manifest`, `stale`, `tarball` and `packages.spec` (and `emit.spec.ts`, `install.ts`) in nxgt-janus, nxgt-core and nxgt-http each, `packages.ts` in nxgt-core and nxgt-http; only nxgt-core has `browser.ts`; this copy and nxgt-janus read a sibling's version from the workspace, nxgt-http and nxgt-core from the packed manifests; `siblings.ts` (an exact range per `workspace:` spec, read from each source `package.json`) and its spec are byte copies in all six repositories (nxgt-janus, nxgt-core, nxgt-http, nxgt-telemetry and nxgt-di took them after #193), written with bracket access (`m['name']`) so that nxgt-core's and nxgt-janus's `noPropertyAccessFromIndexSignature` accepts them; each copy's `manifest.ts` calls it and refuses a `workspace:` left in a packed field, adapted to how that copy reads its manifests; and, outside `scripts/artifacts/`, `check-changesets.ts` is nxgt-janus's alone, as `meilisearch.ts`, `redis.ts` and `seaweedfs.ts` are this copy's. `check-nxgt-versions.ts`, its spec and `.github/workflows/nxgt-versions.yml` are copied from nxgt-janus; this copy reads every workspace the root `package.json` names, `examples/*` included, where nxgt-janus's reads `packages/*` alone, so it names a directory from the root (`examples/hono-api`), not from `packages/`, and it counts a private workspace's `dependencies` as devDependencies (`folderOf` and `manifestOf`, which nxgt-janus's has not). `emit.ts` and `emit.spec.ts` are byte copies of nxgt-graphql's (softistx/nxgt-graphql#53) and nxgt-zod's (softistx/nxgt-zod#6), which added the `.js` rewrite of emitted declarations and the `nodenext` fixture pass; this copy's `build.ts` writes its declarations with `Bun.build`'s `dts: true` (Bun 1.5), so it holds no rewrite of them, only the `declarationSpecifiers` check that no relative import lacks its extension, and its `tarball.ts` also refuses a shipped `.aot.ts` |
| `scripts/publish.ts`, `scripts/artifacts/manifest.ts`, the workflows and `.github/actions/setup` | public on npmjs under `@softistx`, one registry; nxgt-janus still differs | the move of 2026-11-04, the registry switch of 2026-11-14 and the public npmjs switch of 2026-11-19; the sibling repositories not yet moved still publish `@nxgt/*` to npm |
| `pagination/page.ts` and `pagination/cursor.ts`, in `@softistx/drizzle` and `@softistx/mongo` | every package is standalone, and a shared `@nxgt/pagination` would make one depend on a sibling for four exported shapes. `page.ts` is the closest of the two — 104 and 109 lines, fifteen of them different — so **a fix in one is a fix to make in the other**. `errors/data-error.ts` looks like a third copy and is not: the classes differ. `@softistx/s3`'s `ObjectPage` is **not** a copy either — four lines agreeing with `CursorPage`'s shape so a caller pages the same way, with no logic to keep in step. Mongo's `cursor.ts` also carries `cursorKey` and `splitKey` (the optional scope hash suffix on the key, mongo#233); drizzle's has no scope — a deliberate difference, not drift |
| `checkKeep` in `@softistx/mongo-backup`'s `src/backups/options.ts`, and `checkPolicy` in `@softistx/backup`'s `src/rotation/policy.ts` | the rule list and its "a whole number, 1 or more", copied so `mongoBackups()` refuses a bad `keep` when it is called rather than in `prune` after every backup is stored; exporting `checkPolicy` would be a minor of `@softistx/backup` and a peer range moved for one check. `RULES` is `satisfies readonly (keyof KeepPolicy)[]`, and `RULES_COVER_KEEP` fails the typecheck when `KeepPolicy` gains a rule the copy lacks. What differs: the copy's one message names no rule (`mongoBackups: keep must be false, or name rules each a whole number, 1 or more`) and accepts `false`; `prune` still runs `checkPolicy`, so the original stays the authority |
| `connection/connect.ts`, in `@softistx/mongo` and `@softistx/redis` | reference-counted client sharing per URI, copied rather than factored: a shared `@nxgt/connection` would make both depend on a sibling for one function, and layering comes first. **97 lines are identical**, comments included — measured as the sorted, trimmed, non-empty lines the two files share, 97 of mongo's 189 and of redis's 168 — closer than `page.ts` — so **a fix in one is a fix to make in the other**, and a spec added to one belongs in the other. What deliberately differs: `@softistx/redis` has no `db`, holds the `RedisClient` itself rather than a `Promise<MongoClient>`, closes synchronously, closes sequentially in `closeRedis` where `closeMongo` uses `Promise.all`, and compares options with `Bun.deepEquals` in place of a hand-written `sameValue`. Since the error-code work, a sixth: `@softistx/redis`'s `ping` races the command against a timer of its own and reports `PING_TIMEOUT` on the result, and `@softistx/mongo`'s races a timer too, but reports a `ConnectionError` (code `CONNECTION`, message `ping: no answer in …ms`), not a `PING_TIMEOUT` code, and a 250 ms grace after `timeoutMS`, so that the driver's own `MongoOperationTimeoutError` still wins when the driver honours the deadline. Measured on mongodb 7.6.0, `timeoutMS` does not bound server selection: one of the next pings on a connected client that just lost its server waited `serverSelectionTimeoutMS` (30 s). The wiring's `pingMongo` calls that same `ping` for a database whose client the configuration handed in. Both connection failures are a class with a code now, and **neither carries the URI** — a connection string holds the password, and a spec in each asserts its absence |
| `idempotency/result.ts` and `RELEASE` in `idempotency/scripts.ts`, after `bindCache`'s `checked`/`get` in `cache/bind-cache.ts` and `withLock`'s `RELEASE`, **now in one package** | not code — no line is shared, though the layering no longer forbids it — but the same behaviour on purpose: a value parsed with the caller's schema on the way in (z.input → z.output) and on the way out, the stored form being what the schema gave back, and a lock-like key released only by a compare-and-delete on the holder's own token. **A rule changed in one is a rule to consider in the other.** What deliberately differs: a stored value the schema refuses is a **miss** for a cache and `INVALID` for an idempotent result, which stands for work already done; `run` parses its result back from JSON before storing it, where `remember` does not; the idempotency token lives in a hash field beside the state, not as the key's value; and `INVALID` names zod's issue **codes** only, where `bindCache`'s message joins zod's messages — which on zod 4.6.5 can quote a stray key. **Why nothing was shared when the guards moved in:** `checked` is a closure over a cache's definition that throws `RedisError` with zod's messages, and `toStored`/`fromStored` throw `GuardError` with issue codes only and parse twice, so a common function would take the error and the message as arguments and leave nothing; and `withLock`'s `RELEASE` is a string `GET` compared with a token and sent by `client.eval`, where the idempotency one is `HMGET` of two hash fields sent by `runScript` (`EVALSHA`) — what could be shared is `runScript`, which `withLock` could call instead of `client.eval`, and that is a change to the lock's behaviour left for its own PR |
| `src/backups/key-file.ts` (and the bin `src/cli.ts`) of `@softistx/mongo-backup`, copied into `@softistx/postgres-backup` | the key file, its checks and `keygen`, copied because `@softistx/backup` has no key-file surface and neither adapter should gain a peer on the other; a shared home would be a new public surface of `@softistx/backup`. The copies differ only by the package's name, its error class and comments. **A fix in one is a fix to make in the other** |
| `checkKeep`, `RULES` and `RULES_COVER_KEEP` in `@softistx/postgres-backup`'s `src/backups/options.ts` | a third copy of the rule list below, for the same reason as `@softistx/mongo-backup`'s |
| `test/rejection.ts` of `@softistx/mongo`, copied into `@softistx/drizzle`, `@softistx/redis`, `@softistx/s3`, `@softistx/scan`, `@softistx/image`, `@softistx/backup`, `@softistx/mongo-backup`, `@softistx/postgres-backup` and `@softistx/mongo-meilisearch` (as the kit's copy, moved there when `@nxgt/mongo-search-kit` was folded in) | the helper that holds an expected rejection with `.then` where the promise is made — see Tests. `@softistx/redis`'s (moved there from the former `@nxgt/redis-guard`, since dropped) is the full copy, `rejectionMessage` included, and `@softistx/s3`'s, `@softistx/image`'s, `@softistx/backup`'s, `@softistx/mongo-backup`'s, `@softistx/postgres-backup`'s and `@softistx/mongo-meilisearch`'s are `@softistx/redis`'s byte for byte; `@softistx/drizzle`'s is an earlier, shorter one with `rejection` alone and a shorter comment. **A fix in one is a fix to make in the others** |
| `test/server.ts` of `@softistx/mongo` and of `@softistx/meilisearch`, as `test/mongo.ts` and `test/meilisearch.ts` in `@softistx/mongo-meilisearch`, `test/mongo.ts` alone in `@softistx/mongo-backup` (its `dbName` apart), and once more in `examples/hono-api/test/mongo.ts` and `examples/mongo-backup-job/test/mongo.ts` (the version and cache only) | a package reaches no sibling's tests, and an example reaches no package's. Keep `MONGOD_VERSION` equal in all five mongod copies: CI keys the mongod cache on the hash of those five files. (There were seven until `@nxgt/mongo-kit` was folded into `@softistx/mongo`, and six until `@nxgt/mongo-search-kit` was folded into `@softistx/mongo-meilisearch`; the copies in each went with them.) |
| `test/redis.ts` of `examples/hono-api`, copied and trimmed to `redisBin` and `startRedis` into `examples/queue-mails` | an example reaches no other example's tests, and both only start `$REDIS_BIN` with no version pin, so the CI cache key is unchanged |
| `test/server.ts` of `@softistx/meilisearch`, a **third** time as `test/meilisearch.ts` in `@softistx/drizzle-meilisearch` (a fourth lived in `@nxgt/mongo-search-kit` until it was folded in) | the same rule. The Meilisearch cache key hashes `scripts/meilisearch.ts` alone — the script pins the version, and the copies only start the binary it prints — so a new copy needs no CI change |
| `test/db.ts` of `@softistx/drizzle`, copied into `@softistx/drizzle-meilisearch` | the PGlite helper: one database per spec file, `reset` between tests. The copy carries this package's own `test/schema.ts` — one `articles` table instead of five — so only the four lines around `createTestDb` are the same |
| `batch.ts`, `documents.ts`, `errors.ts` and `reindex.ts`'s `sendAll`/`removeUnwanted`, in `@softistx/mongo-meilisearch` and `@softistx/drizzle-meilisearch` | the two bridges write to Meilisearch the same way: chunking by `batchSize`, one `Entry` per id so adds and deletes cannot race, `keyOf` telling `1` from `'1'`, the same `SearchSyncError`/`failed` pair, and the same read-back of the index 1 000 ids at a time to find what to take out — `LIST_LIMIT`, `missingIndex` and `removeUnwanted` are identical. **A fix in one is a fix to make in the other.** What deliberately differs: `entryOf` takes a row and reads its id through the caller's required `toIndexId` instead of taking a Mongo `_id`; the batch helpers take a `wait` flag, because only `reindexAll` waits here; `reindexAll` takes a per-call `pageSize` where the Mongo one reads `ctx.pageSize`, and an `onPage` progress callback the Mongo one has not (its reindex runs inside `start` as often as from a script), and takes no resume token before the scan and saves no state after it; the Drizzle error has no `HISTORY_LOST`, `RUNNING` or `LEASE_LOST`, and so no `holder` or `expiresAt`, since nothing is followed and nothing is leased; and **the dedup by `Entry.key` sits on the other side** — the Mongo bridge's follower buffers into a `Map` before calling `send`, while here the list of rows is the caller's, so `indexRows` keys it itself, last one wins |
| The stamp **policy** — optimistic lock, actor stamps and `upsert`'s rules — in `@softistx/drizzle`'s `pg/repository/stamp-writes.ts` and `operations/upsert.ts`, after `@softistx/mongo`'s `collection/stamp-writes.ts`, `documents.ts` and `operations/upsert.ts` | not code — no line is shared, and the two drivers could not share one — but one behaviour kept parallel on purpose, down to the names: `upsert(where, values)` with the `where` written as well as matched, a `version` in `update`'s patch that is checked and never written, `updateMany` and `upsert` refusing one, every update raising it, `OptimisticLockError` with `expectedVersion`/`actualVersion` and a second read to tell a moved row from a missing one, `as(actor)` and the `actor` option, a soft-deleted row an upsert will not write over, and no update that moves a document's key — `@softistx/drizzle` 0.6.0 refused a primary-key column in `update`/`updateMany`, and `@softistx/mongo` 0.18.0 brought the same rule to `_id` in `update`, `updateMany` and `upsert`, with the message in drizzle's shape (`update on "users": "_id" is immutable, …`). **A rule changed in one is a rule to consider in the other.** What deliberately differs is listed once, in `packages/drizzle/docs/guide/stamps.md` ("How this differs from `@softistx/mongo`"): the stamps are read off the table by column key rather than declared; a stamp or a version a write gives itself is kept rather than refused; `optimisticLock: false` makes `version` an ordinary column rather than refusing an expected one; refusals are `ArgumentError`s; a soft delete and a restore also stamp `updatedAt`/`updatedBy`; PostgreSQL requires the unique constraint an upsert conflicts on; a key given as `undefined` is dropped there and refused by `@softistx/mongo`, and a key in an upsert's values is the insert's id there and refused by `@softistx/mongo`, whose insert takes `_id` from the filter; and there are no hooks, so nobody is told which half of an upsert ran; and `update`/`updateMany` take `{ audit: false }` in both (a silent update: no stamps, an `$onUpdate` `updatedAt` set to its own value; `@softistx/mongo` also skips the `after` hooks, which `@softistx/drizzle` does not have) — a silent-update rule changed in one is one to consider in the other |
| `idempotency/lease/heartbeat.ts` (`keepLease`) and `RENEW` in `@softistx/redis`, after `keepLease`/`renew` in `@softistx/mongo-meilisearch`'s `run/lease.ts` | not code — no line is shared, and the layering forbids the import — but the same heartbeat on purpose: an interval of a third of the lease, a renewal filtered on the holder's own token that marks the lease lost when it matches nothing and stops the beat, a renewal that fails to reach the server tried again at the next beat, and one in flight at the stop reporting nothing. **A fix to renewal in one is a fix to consider in the other.** What deliberately differs: the renewal is a Lua script on one hash, not an `updateOne`, and it also refuses a record no longer `running`, so a finished result's `ttl` is never cut to a lease; a lost lease is reported only when `work` finishes (`LEASE_LOST` from `run`), never by stopping anything, since `work` is the caller's and cannot be interrupted; the renewal promise takes both handlers where it is made; and there is no `confirmLease` — `COMPLETE`'s own token check is the confirmation |
| `run/lease.ts` in `@softistx/mongo-meilisearch`, after `migrations/lock.ts` in `@softistx/mongo` | a bridge takes no sibling's internals, and the lock is not exported. Both keep one document timed by the server (`$$NOW`), name the holder `host:pid:<ObjectId>`, renew with an update filtered on the holder, and release with a `deleteOne` on it; the refusal carries the lease document's `holder` and `expiresAt`, under the same names and types as `MigrationLockedError`'s. **What deliberately differs is the taking**: the lease is one `findOneAndUpdate` with `upsert` whose pipeline update keeps a live holder's fields and writes its own when the lease lapsed — no `$documents`/`$merge` `aggregate`, which a failpoint on the change stream's `aggregate` also caught; and a lease found lost stops the running sync, or the reindex before it removes or records, with `LEASE_LOST`, where the lock only fails the migration run. A fix to renewal or release in one is a fix to consider in the other |

## Keeping the code maintainable

These are measured limits, not taste. They exist because both packages grew
the same shape before anyone looked: `@softistx/mongo`'s `build()` reached **487
lines** and `@softistx/drizzle`'s **353**, and both have since been taken apart
the same way — the drizzle one down to **31**. The drizzle number said 321 for
longer than it was true, which is its own lesson: measure it when you touch
the file.

- **A long file of declarations is fine; a long function is not.** A type or
  an options interface earns its length in documentation —
  `mongo/src/collection/types.ts` is 618 lines and every one of them is a
  declaration with a reason. A *function* past **80 lines** is the signal.
  Keep a source file under **250** lines; when it climbs, it is almost always
  one function that grew, not a file that filled up.
- **A builder that grows becomes a context plus modules by role.** When a
  factory accumulates a closure — ten captured variables and twenty inner
  functions — extract the resolved state into a `context.ts`, and move the
  methods into modules named after what they do: `filters.ts`,
  `documents.ts`, `operations/reads.ts`, `operations/writes.ts`,
  `operations/paginate.ts`. Each takes the context as its **first
  argument**. `mongo/src/collection/` is the worked example, and the factory
  that is left (`get-collection.ts`) only assembles and proxies.
  `@softistx/drizzle`'s `pg/repository/` is the second one, done the same way and
  on purpose in a PR of its own: `create-repository.ts` fell from **419 lines
  to 103** and its `build()` from **353 to 31**, against an unchanged 113
  tests. A split like this is never made in the same PR as a behaviour
  change — the identical test count is the only evidence that nothing moved,
  and it is worthless if the tests changed too.
- **The context holds data, not closures.** This is the half of the rule that
  is easy to miss, and it was missed here first: a `createContext` that
  resolves the options *and* returns eight functions closed over them is the
  same factory one size down, and it grew straight back to 173 lines. Once
  `hasOwnId` and `parses` were on the context like every other resolved
  value, every helper became a plain function over it and the factory fell to
  **41 lines**. If a context field cannot be printed, it does not belong on
  the context. The one exception is the caller's own hooks,
  which are handed over as given: the rule is about closures the package
  builds.
- **A folder is a subject; when one holds more than one, split it.** A
  folder past a dozen source files, or one whose files need a prefix to tell
  them apart (`hook-types`, `change-types`), is several subjects. In
  `mongo/src/collection/` the root keeps what every subject shares — the
  surface (`get-collection.ts`, `types.ts`, `auto-sync.ts`), the
  `context.ts`, `filters.ts`, `documents.ts`, the reading of the strings a
  caller passes, `coerce.ts`, and the stamp-write policy `documents.ts`
  applies, `stamp-writes.ts` — and each subject has a folder whose files drop the prefix:
  - `operations/` — `reads`, `writes`, `upsert`, `paginate`;
  - `hooks/` — `types`, `sets`, `hooked`;
  - `changes/` — `types`, `events`, `subscription`, `retry`;
  - `aggregation/` — `types`, `distinct`, `group-by`, `aggregate-read`, `populate`.

  A subject imports the root, and another subject only one way: `hooks/`
  wraps `operations/writes`, so `operations/` never imports `hooks/`. Only
  `get-collection.ts` and `types.ts` reach into all of them. The one root
  import of a subject is `context.ts` → `hooks/sets`, a leaf that imports
  nothing and turns the `hooks` option into context data.
- **Specs are split by subject, not one per source file.** `@softistx/drizzle`'s
  `pg/repository/` has seven — `create-repository` for what the factory
  decides, `operations/reads`, `operations/writes`, `operations/upsert`,
  `soft-delete`, `optimistic-lock` and `actors` (which also holds the silent-update specs, as `@softistx/mongo` keeps them in `stamp-writes`) — and a spec file is not
  free: it opens a database of its own. Measured, `createTestDb` costs
  0.8-2.0 s cold and far less warm, so two more files cost **+0.5 s**; the
  three the parity with `@softistx/mongo` added, with their 33 tests (and one
  more in `columns.spec`), took the suite from **9.1-10.1 s** to
  **11.9-13.3 s** over five runs; `@softistx/s3` was left whole because the same measurement
  came back at **+13 s** on a 5 s suite, one SeaweedFS per file — before
  `stop()` took SeaweedFS down with `SIGKILL`. Its second server file,
  `operations/presign-post.spec.ts`, measured the cost again: the suite went
  from **9.1 s** to **10.5-15.4 s** over five runs, 2.1 s of it the expiry
  spec's own wait, against a file that would have taken `bind-bucket.spec.ts`
  past 850 lines. Measure before splitting, and say the number. Today (2026-10-15, 11 files,
  157 tests, 1-min load 4-5) `packages/s3` takes **57 s** (82 s before
  `test-s3.spec.ts` shared one server across the four specs that only need one
  running), 36 s of it `test-s3.spec.ts` alone: 15 specs, most starting a
  SeaweedFS of their own, about 3.7 s each. `collection/` has
  fourteen, beside the code they test: `id`, `coerce`, `upsert`,
  `optimistic-lock`, `soft-delete`, `stamp-writes`, `driver-methods`,
  `auto-sync` and the general one at the root,
  `operations/paginate`, `hooks/hooks`, `changes/changes`,
  `changes/subscription` and `aggregation/aggregation`. Beside `collection/`,
  `connection/connect` covers `connectMongo` and `connection/ping-lost` the ping after the server is lost (about 3 s of the suite), `migrations/` has three:
  `plan` (the list against the records, no server), `migrate` and `lock`, and
  `gridfs/` has three: `define-bucket` and `serve` (no server) and `gridfs`
  (everything against one). A refactor that moves code must leave them untouched —
  if a spec has to change, the refactor changed behaviour.
- **A deduplicating write elects on the server, never on a rule each caller
  works out for itself.** `putOnce` in `@softistx/mongo/gridfs` is the worked
  example, and the reason is measured: the copies collide on the unique
  `{ files_id, n }` index and then on `_id`, because the bytes decide the id.
  An order every caller computes the same way — `(uploadDate, _id)` — cannot
  do it, whatever the key: a document is not visible when it is written but
  when it is committed, so the copy that is first by any client-side key can
  be the last one anybody can see, and every caller then finds itself first.
  That was a released defect, not a theory. It follows that `putOnce` creates
  the bucket's indexes itself whatever `autoSync` says, that `drop()` forgets
  the memo of having created them, and that **no call removes a `files`
  document it did not write** — a caller takes back only the chunks whose
  `_id` it wrote.
- **A public method that refuses something must have a `@ts-expect-error`
  case** in `test/types/`. Type safety is what the compiler rejects, not what
  the README claims: when this was last measured on `@softistx/mongo`, **seven of
  twelve** plausible mistakes still compiled.
- **Never factor across packages.** Layering comes first; a near-copy goes in
  the duplication table above instead, with what makes the two diverge.
- **Refactoring is its own pull request**, with a `chore:` commit and a patch
  changeset that says plainly that nothing public moved. The proof is that
  the test counts are identical on both sides of it.
- **The `code-reviewer` agent** checks all of this. It comes from the shared
  `nxgt-review` plugin (marketplace `nxgt-core`), and reviews against this
  file and its reference for this repository,
  `plugins/nxgt-review/references/nxgt-data.md` in `softistx/nxgt-core`. It
  reads and reports; it does not edit. Run it before opening a pull request
  (skill `review-before-a-pr`), and `documentation-auditor` (plugin
  `nxgt-docs`) beside it when a public surface changed. A rule changed here
  is changed in that reference too.

## Conventions

- Biome, with tabs and single quotes. Run `./node_modules/.bin/biome check
  --write` before committing, and `bunx biome ci` must pass, as in CI.
- Commit messages and PR titles follow the global Conventional Commits rule
  ("Commits" in `~/.claude/CLAUDE.md`).
- Git: the default branch is `develop`. Work on a feature branch and open a
  pull request into `develop`.
- A repository script is a TypeScript file run by Bun, with Bun Shell, not a
  `.sh`.
- **Imports carry no extension**: `from './repository'`, not
  `'./repository.js'`. Every tsconfig here resolves as a bundler does, and
  Bun runs the specs the same way. The READMEs' examples carry none.
  Bun writes each relative import of an emitted `.d.ts` with its `.js`, which
  a consumer under `nodenext` needs (without it every name re-exported
  through it vanishes, TS2305), and `build.ts` fails on one that lacks it.
- **A package's `README.md` is its package page.** It is read by someone who
  has never seen this repository: organize it by section, with a copy-paste
  example each, an **API** section and a **Traps** section, and never name a
  private application.
- Specs live next to the code they test (`*.spec.ts`), and files are
  organised in folders by role (`errors/`, `pagination/`, `pg/repository/`…),
  not flat.
- **A package keeps its own errors.** `@softistx/drizzle` throws `DataError` and
  its subclasses; it depends on no exception package.
- **Which base class, and whether a refusal gets a code.** Two questions, and
  they are answered separately.
  - *A code, or a bare `TypeError`?* A refusal at **definition or wiring
    time** — `defineCache('')`, `defineBucket({})`, a table with no primary
    key — stays a bare
    `TypeError`: it cannot come from a request, and no handler should answer
    it. A refusal at **call time, on a value that could have come from a
    request** — a `where`, an `orderBy`, an `acl`, an `expiresIn` — carries a
    class with a `code`, so a handler answers 400 without matching message
    text.
    A connect with conflicting options for a shared URI is a deliberate
    exception the other way: it carries `URI_CONFLICT` (a `RedisError` in
    `@softistx/redis`, a `UriConflictError` in `@softistx/mongo`), because
    consumers detect it by class or code; it shipped as a 0.x minor with a
    migration note.
    `WriteStageError`, in `@softistx/mongo`, is one too: `aggregateRead`'s refusal
    of a `$out`, a `$merge` or a stage it cannot read carries `WRITE_STAGE`,
    because the pipeline can come from a request and a handler answers 400 by
    code.
    `WiringError`, in `@softistx/mongo`, is another deliberate exception: almost every
    one of its refusals is wiring-time, and it still gives them codes, because
    it has eight distinct ones and a start-up script wants to tell them apart. The
    rule underneath is **a handful of refusals can be told apart by their
    sentence; a dozen cannot**.
  - *Extend `Error` or `TypeError`?* Extend whichever class the refusals it
    replaces already threw, so no consumer's `catch` stops working.
    `WiringError` and `ArgumentError` replaced bare `TypeError`s, so they extend
    `TypeError`; `DataError`, `RedisError` and `S3Error` never replaced one,
    so they extend `Error`. A class that extends `TypeError` must be tested
    for **before** any `TypeError` branch in a handler, and its docs say so.
    `RedisError`, `UriConflictError` for `URI_CONFLICT` and `@softistx/image`'s
    `ImageError` with `INVALID_OPTIONS` (a bad `renderImage` size, `quality` or
    limit, which was a `TypeError`: a handler answers every `ImageError` with a
    4xx, so a 500 for a bad option was the bug) are a deliberate exception to
    "extend the class the refusal replaces": accepted as a minor with a
    migration note, so an `instanceof TypeError` catch stops matching those
    cases.
  - `@softistx/mongo` has **no** `ArgumentError`: a refused argument to a
    collection method there is a bare `TypeError`, and
    `packages/mongo/docs/guide/errors.md` says so outright, because an
    application on both it and `@softistx/drizzle` gets a code for one and message
    text for the other. The **wiring's** refusals are the one place it has a
    code: `defineMongo`, `openMongo` and the rest of `src/wiring/` throw a
    `WiringError`, a `TypeError` with a `code`, and that guide says it too.
    One of them is call-time: `mongo.database(name)` takes a tenant's name,
    which can come from a request, so its refusal has a code of its own,
    `DATABASE_NAME`, whose message never repeats the value.
- **A message names what failed, not only what was wrong.** Every one of these
  packages has several calls that take options under the same names — `page`,
  `pageSize`, `limit`, `after` — so `limit must be an integer of at least 1`
  is true and useless: a log line holding it says which of an application's
  listings produced it never. A refusal names the call and the thing it was
  on, and it names the call **a consumer wrote**, not the function behind
  it: `paginate on "uploads": limit must be…` for a bucket's listing, whose
  internal function is `paginateFiles`,
  `Invalid cursor in paginateByCursor on "posts": …`,
  `Chunk 4 of file 6721… in "uploads" holds a string where its bytes should
  be`. Where a message is what a consumer searches for, the searchable lead
  stays in front and the call is named after it. A helper that several calls
  share takes an optional trailing `where` rather than being copied per call.
- **A message reports a shape, never a value.** A transform's return, a
  chunk's `data`, an option off a request body: say `a string`, `an array`,
  `no data field`. The value came from somewhere this package does not
  control and can hold anything the documents held.
- **`process.emitWarning` is the one warning channel.** Nothing here logs on
  its own account. A `bin` target (`@softistx/mongo-backup`'s `src/cli.ts`)
  writes to the console, since that is its output; elsewhere in
  `packages/*/src`, the one `console.error` is `@softistx/redis`'s
  default `onError` (of `subscribe` and of `createRawSubscriber`) and the default `onConnectionError` of `subscribe` (one shared function), which are callbacks the caller replaces — a message that
  would otherwise end the process, not a package deciding to write. A
  package that has something to say and nothing to refuse — a GridFS bucket
  whose missing index makes every read a collection scan — emits one
  `process` warning with a `code` of its own (`NxgtGridFSMissingIndex`), once
  per subject for the life of the process. It is the one channel every
  application already has, it can be listened to with `process.on('warning')`
  or silenced, and it commits nobody to a logger. Measured on bun 1.4.2: a
  listener receives it *and* Bun prints it, unlike Node, where a listener
  replaces the default print. A warning never throws and never delays the
  call it is about: probe beside the work, not in front of it, and forget a
  probe that failed so the next call tries again. The memo is a module-level
  `Set` keyed by the subject's own name — `<database>:<bucket>` — and it has
  no reset: a suite that wants to observe the warning binds a bucket of its
  own rather than clearing the memo, because a reset exported for the tests
  is a reset an application can call, and the promise is once per process.
- **The verb says what the function does.** `define*` describes and touches
  nothing (`defineCollection`, `defineIndex`, `defineMongo`,
  `defineMigration`); `get*` and `bind*` attach to a live client without
  reaching the server (`getCollection`, `bindIndex`); `connect*` opens it
  (`connectMongo`). `create*` assembles an object and does **no** I/O:
  `createRepository`, `createSearchSync` and `createContext` are all
  synchronous. `open*` is the wiring's `connect*`: `openMongo` and `openRedis`
  are `async`, take what `defineMongo` and `defineRedis` described, and open
  the clients. (`createKit` was an `async` `create*`, kept on 2026-09-17; the
  rename to `openMongo` ended that exception, so a second async `create*`
  has no precedent left.)

### The plugin for apps: changed in the same pull request

`plugins/` is not a package folder and the repository is not a marketplace:
`plugins/nxgt-data/` is the app-facing plugin, listed by the softistx/plugins
catalogue through a `git-subdir` source. It holds the skill `use-nxgt-data`
(which package for which need, the peers, the contracts, the traps), its
generated `references/packages.md`, and the agent `nxgt-data-upgrade-assistant`
(upgrades an app from the CHANGELOG). It has no `version`: it follows the
commits. It points at the README and `docs/` each package ships and copies
nothing.

**A PR that changes a package's public surface (an API, an export, a peer, an
error or a trap) updates its docs and this plugin in the same PR.** A change to
a package manifest or to a page of its `docs/` is followed by
`bun run plugins:index`; `scripts/plugin-manifests.spec.ts` (run by
`bun test ./scripts/`) fails when `references/packages.md` is stale. A new
package or subpath is a row of the skill's table and a line of its Traps list.

## Known state

`bun run test` is **2685 pass, 0 fail**, measured by a full run on
2026-10-19 (the queue effort, before its release): drizzle 167, meilisearch
130, mongo 667, drizzle-meilisearch 42, mongo-meilisearch 75, redis 991, s3
157, backup 196, mongo-backup 68, `mongo-backup-job-example` 2,
`queue-mails-example` 4, hono-api-example 43 and the scripts' 143. The queue
brought redis from 255 to 991 and added the example; s3 and the scripts grew in
efforts of their own. The earlier 1842 (2026-10-05) was 1812 plus the 30 specs of the wired guards (`wiring/guards.spec.ts` and
`wiring/config/guard-refusals.spec.ts`); no other spec was added. (1812 was
measured on 2026-10-04, after `@nxgt/redis-guard` was dropped: the earlier 1815
less the 3 identity specs of `redis-guard`'s deprecated re-exports.)
The three kits (`@nxgt/redis-kit`, `@nxgt/mongo-kit` and `@nxgt/mongo-search-kit`)
were folded into `@softistx/redis`, `@softistx/mongo` and `@softistx/mongo-meilisearch`,
and `@nxgt/redis-guard` into `@softistx/redis`, and all four were removed from the
repository on 2026-10-04; their last versions are deprecated on npm.
The scripts' count once held 3 of `run-script.spec.ts` (then in
`redis-guard`, now `packages/redis/src/scripts/`) run a
second time. The root script runs `scripts/redis.ts` once, then one process per package, then
the scripts' specs through `bun test ./scripts/`. The leading `./` matters: a
bare `bun test scripts` is a substring filter, and on 2026-09-28 it ran 64
tests across 11 files,
`packages/redis/src/scripts/run-script.spec.ts` included (it sat in
`packages/redis-guard/` then). Treat any
failure as yours. `@softistx/image` is not in these counts: its suite is 121 tests
across 15 files (measured 2026-10-25, on SeaweedFS). `@softistx/s3` has grown since the full run above: 191 tests across 16 files (measured 2026-10-25 with the deadline on `put` and `list`; backup 196, image 121 unchanged).

- **The test mongod runs with `enableTestCommands`**, so a spec can make it
  fail a command on demand with `t.failNext(['getMore', 'aggregate'], …)`.
  That is how the change-stream specs reach the reopen path, and the error
  code matters — all measured:
  - **43** (CursorNotFound) is the transient one to use. The driver resumes
    once by itself after a failed `getMore`, so fail its `aggregate` too.
  - **91** makes the driver forget the server: every command after it waits
    about ten seconds.
  - **2, 9, 14, 40647** are the caller's own input and are not retried, so
    they cannot stand for a transient failure.
  - `t.clearFailures()` turns a failpoint off; setting `times: 0` still fails
    one more command. The subscription spec calls it after each test.
- **The packages' suites run in parallel, and each wants a server**: a mongod,
  a Meilisearch binary and PGlite, all at once. On a machine that is short of
  memory they fail together, and the failures do not look like what they are: a
  mongo `beforeAll` that times out is reported as `(fail) (unnamed)` and raises
  the test count by one, and Meilisearch fails its first test after several
  seconds and the rest in a millisecond each. Before reading that as a
  regression, run the packages one at a time — green in series means it was the
  machine, not the code.

- **The migration lock is timed by the server (`$$NOW`)**, and two things
  mongod 8.2 refuses shaped how it is taken — both measured:
  - `$expr` in the filter of an **upsert** ("not allowed in the query
    predicate for an upsert"), so taking the lock is two atomic writes: an
    insert, then a take-over of a lapsed lock by an update filtered on
    `$expr`;
  - `$documents` on a **collection's** `aggregate` (it needs
    `{ aggregate: 1 }`), so the insert is `db.aggregate([{ $documents }, { $merge,
    whenMatched: 'fail' }])`, which answers 11000 when the lock exists.
  - `@softistx/mongo-meilisearch`'s lease on a sync name gets round the first
    one differently: its upsert filters on `_id` alone and puts the decision
    in a **pipeline update** (`$cond` on `$expiresAt <= $$NOW`), which the
    server accepts; two racing inserts answer 11000 to the loser.

- **Meilisearch answers `succeeded` to a settings update whatever it holds**:
  measured on v1.53.2 with an unknown ranking rule, an empty dictionary entry
  and a 600-character sortable attribute. A failed settings task therefore
  cannot be produced against a real server, so `syncIndex`'s `TASK_FAILED` and
  `index_already_exists` branches are covered by a scripted client in
  `sync-index.spec.ts`. Everything a server does reach is tested against the
  real one.
