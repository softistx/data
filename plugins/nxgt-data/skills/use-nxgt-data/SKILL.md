---
name: use-nxgt-data
description: >-
  Wire and use the @softistx data packages in an application: pick the package
  by need (MongoDB collections from a Zod schema, Drizzle repositories on
  PostgreSQL, Redis caches, locks and queues, S3 buckets, Meilisearch indexes
  and the bridges that keep them in step, encrypted backups, avatar and photo
  uploads), install the right peers, and respect the contracts the packages
  state. This is the index: the packages ship the detail. Use when an app
  depends on @softistx/mongo, drizzle, redis, s3, scan, meilisearch, backup, image or
  a bridge between them; when it adds a collection, a repository, a cache, a
  lock, a rate limit, an upload, a search index or a backup job; or when an
  error comes from one of these packages.
---

# Skill: Use the nxgt-data packages

This skill is the index: which package, which peers, which traps. The detail
lives in what each package ships, and **the installed copy is the one that
matches the app's version**. Read it there, never from memory.

```
node_modules/@softistx/<pkg>/README.md                    Install, API and Traps: read before writing code
node_modules/@softistx/<pkg>/docs/README.md               every guide, and when to read it
node_modules/@softistx/<pkg>/docs/guide/                  one page per area, every option with an example
node_modules/@softistx/<pkg>/docs/troubleshooting.md      every error, by the message you see
node_modules/@softistx/<pkg>/docs/roadmap.md              what is next, what is not planned
```

In a monorepo the packages may sit in a parent's `node_modules`: look up the
tree. `references/packages.md` (generated) lists every package with its entry
points, peers and the exact docs pages it ships. The tarball carries no
`CHANGELOG.md`: version history is the `nxgt-data-upgrade-assistant` agent's
job.

## 1. Choose the package by need

| Need | Package |
| --- | --- |
| MongoDB: typed collections from a Zod schema, synced indexes and validator, pagination, transactions, optimistic locking, soft delete, migrations (`/migrations`), GridFS (`/gridfs`), text search inside words (`/search`), an app's whole wiring (`defineMongo`, `openMongo`) | `@softistx/mongo` |
| PostgreSQL: typed repositories over Drizzle tables, pagination, transactions, database errors, common columns (`/pg`) | `@softistx/drizzle` |
| Redis: shared connection, typed caches and channels (their `subscribe` shares one reconnecting subscriber per client), locks, rate limits, idempotency, streams, queue, runtime-named raw channels on one reconnecting subscriber (`createRawSubscriber`, `publishRaw`), the app's whole wiring (`defineRedis`, `openRedis`); `/testing` for specs | `@softistx/redis` |
| Files in S3: buckets described once, typed keys, guarded uploads, presigned URLs; `/testing` for specs | `@softistx/s3` |
| Antivirus scan of uploads with ClamAV, streamed, verdicts as data; `/testing` for a fake scanner and the EICAR file | `@softistx/scan` |
| Avatar and photo uploads: checked, cropped, resized to WebP; one picture of any ratio, capped with `maxSide` (`renderImage`), or just stripped of its metadata (`stripImage`) (`/s3` stores them, `/pdf` draws the pages of a PDF and reads its text) | `@softistx/image` |
| A typed Meilisearch index: definition, synced settings, typed documents and searches | `@softistx/meilisearch` |
| Keep a Meilisearch index in step with a PostgreSQL table | `@softistx/drizzle-meilisearch` |
| Keep Meilisearch indexes in step with MongoDB collections | `@softistx/mongo-meilisearch` |
| Encrypted, verifiable backups of any repository (zstd, age, a manifest written last); append-only on a versioned bucket with Object Lock (`appendOnly`, `listHidden`, `unhide`) | `@softistx/backup` |
| MongoDB as a source and target of `@softistx/backup` (full, incremental, restore) | `@softistx/mongo-backup` |
| PostgreSQL as a source and target of `@softistx/backup` (one database, `pg_dump`/`pg_restore`, verified restore; `postgresBackups` for rotation, restore drills and restore into a new database) | `@softistx/postgres-backup` |

The peers each package adds, with their versions, are in
`references/packages.md` and in each README's Install section. Every package
needs `typescript` 6 or 7. The bridges peer the packages they join, so install
both sides.

Every `@softistx/*` package is public on registry.npmjs.org only: `bun add`
needs no `bunfig.toml` scope entry and no token.

## 2. The wiring path

1. Read `node_modules/@softistx/<pkg>/README.md` (Install, then the section of
   the area needed), then the matching page under `docs/guide/`.
2. For MongoDB and Redis start from the app-wide wiring (`defineMongo` /
   `openMongo`, `defineRedis` / `openRedis`) instead of opening clients by
   hand: the README's Setup section and `docs/guide/wiring/` (mongo) have the
   configuration, the actor and transactions, sync, files and health.
3. Add one package at a time, from its README and guide, and run the app's
   typecheck after each.
4. Put the sync step (indexes, validators, index settings) in the deployment,
   as the package's Sync guide says, not in request handling.
5. Run the specs of what changed, with the tools of the app's own
   `package.json`. Use the packages' `/testing` subpaths where they exist.

## 3. The contracts an app respects

Each rule is stated once, in the docs the package ships.

- **One copy of each peer.** The driver and library peers (`mongodb`, `zod`,
  `drizzle-orm`, `meilisearch`) belong to the app, so there is only ever one
  copy: `node_modules/@softistx/mongo/README.md`, section Install, and
  `docs/troubleshooting.md`, "Install and types". Check with `bun pm ls` that
  the tree holds one version of each.
- **The package owns what it syncs.** A bridge's reindex removes what the
  source no longer holds, and a definition's sync owns its indexes and
  validator: Traps of `mongo-meilisearch`, `drizzle-meilisearch` and `mongo`.
- **Write after the commit.** Search indexing and cache fills happen once the
  transaction has committed: Traps of `drizzle-meilisearch`, and the
  transactions guides of `mongo` and `drizzle`.
- **A read fills no schema default.** A document stored before a field was
  added comes back without it, whatever its type says: the collections guide of
  `mongo`, "Documents stored before a field".
- **A bound `@softistx/mongo` collection passes its session to our methods and
  to `aggregate` only.** `countDocuments`, `bulkWrite` and the other driver
  methods need `{ session: collection.session }`, or they run outside the
  transaction: the transactions guide of `mongo`.
- **`aggregateRead` guarantees no writes and the soft-delete filter on the
  collection's root documents, nothing more.** `@softistx/mongo`'s
  `aggregateRead` refuses `$out` and `$merge` at any depth (`WriteStageError`),
  but `$lookup` / `$unionWith` can read any collection, this one included
  (a self `$unionWith` brings soft-deleted documents back), and it has no
  tenant scope. A pipeline exposed to clients still needs the app's own
  allow-list of stages and `from` / `coll` names: `docs/guide/aggregation.md`,
  "aggregateRead".
- **Search needs mongot, and sync skips it without one.** `@softistx/mongo`'s
  `searchIndexes` (`search`, `vectorSearch`, `autoEmbed`) are synced in place,
  and `$search` / `$vectorSearch` / `$scoreFusion` run through `aggregateRead`
  with the soft-delete `$match` right after the stage. A server without mongot
  is `searchIndexes.unavailable` in the report (`requireSearch: true` throws a
  `SearchUnavailableError`): `docs/guide/search.md`.
- **`appendOnly` relies on the bucket.** `@softistx/backup`'s `s3Repository({ appendOnly: true })` hides only on a versioned bucket, and `prune` still needs `s3:DeleteObject`, with `s3:DeleteObjectVersion` denied: `docs/guide/repositories.md`, "Append-only". `s3Repository` never checks the bucket: call `checkS3Bucket(target, { prefix })` when the storage is configured. A bucket with a default Object Lock retention refuses a `PUT` with no `Content-MD5` (Amazon S3, Backblaze B2): backup sends it from the release after 0.10.0, so upgrade rather than removing the retention.
- **Daily incrementals keep too much in format 1.** `@softistx/backup`'s `bindBackup({ format: 2 })` lets `prune` keep only what kept backups read from (from 0.12). Upgrade every reader and pruner first; the source's names must ascend by UTF-8 bytes: `docs/guide/format-2.md`.
- **A stall limit comes from `onProgress`.** `@softistx/backup`'s `create(source, { signal, onProgress })` reports bytes read and uploaded (from 0.12); restart a timer on each call. Keep the limit above one multipart part's time and, on `localRepository`, a whole object's: `docs/guide/getting-started.md`, "Progress and stalls".
- **Time is explicit.** Deadlines, TTLs and timeouts have units that differ by
  package (`redis` cache seconds, lock milliseconds; `s3` `timeoutMs`): read
  Traps before setting one.

## 4. Traps

Read the Traps section of every package the app uses before shipping. One
pointer per package; the README is the only copy.

- [backup](https://github.com/softistx/data/blob/develop/packages/backup/README.md#traps)
- [drizzle](https://github.com/softistx/data/blob/develop/packages/drizzle/README.md#traps)
- [drizzle-meilisearch](https://github.com/softistx/data/blob/develop/packages/drizzle-meilisearch/README.md#traps)
- [image](https://github.com/softistx/data/blob/develop/packages/image/README.md#traps)
- [meilisearch](https://github.com/softistx/data/blob/develop/packages/meilisearch/README.md#traps)
- [mongo](https://github.com/softistx/data/blob/develop/packages/mongo/README.md#traps)
- [mongo-backup](https://github.com/softistx/data/blob/develop/packages/mongo-backup/README.md#traps)
- [mongo-meilisearch](https://github.com/softistx/data/blob/develop/packages/mongo-meilisearch/README.md#traps)
- [postgres-backup](https://github.com/softistx/data/blob/develop/packages/postgres-backup/README.md#traps)
- [redis](https://github.com/softistx/data/blob/develop/packages/redis/README.md#traps)
- [s3](https://github.com/softistx/data/blob/develop/packages/s3/README.md#traps)
- [scan](https://github.com/softistx/data/blob/develop/packages/scan/README.md#traps)

The links name the source repository (public); in the
app, the same text is `node_modules/@softistx/<pkg>/README.md`, section Traps.

## 5. When the docs and the code disagree

The installed README and `docs/troubleshooting.md` win over this skill. Search
`troubleshooting.md` of the package for the exact message first. A bug, a
missing feature or a wrong doc in one of these packages is an issue on the
`softistx/data` repository, never a workaround built on parsing an error
message.
