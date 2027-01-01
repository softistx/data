# data

Data access for TypeScript apps: the code written around every table, once.

| Package | |
| --- | --- |
| [`@softistx/backup`](packages/backup) | encrypted, verifiable backups on Bun: each entry compressed with zstd then encrypted with age, a manifest written last that pins every object, checked before a byte is decrypted, and several repositories at once |
| [`@softistx/drizzle`](packages/drizzle) | typed repositories over Drizzle ORM tables, offset and cursor pagination, transactions, database errors you can `instanceof`, and the columns every table has. PostgreSQL first |
| [`@softistx/drizzle-meilisearch`](packages/drizzle-meilisearch) | keeps a Meilisearch index in step with a PostgreSQL table: a transform typed by both sides, a full reindex that also takes out what the table no longer holds, and one call per write. No change feed, and none pretended |
| [`@softistx/image`](packages/image) | avatar and photo uploads on Bun's own `Bun.Image`: checked by magic bytes, cropped square, resized to WebP with every metadata stripped |
| [`@softistx/meilisearch`](packages/meilisearch) | a typed Meilisearch index on the official SDK: one definition for its uid, primary key and settings, settings synced idempotently, and documents and searches typed by it |
| [`@softistx/mongo`](packages/mongo) | a typed MongoDB collection from one Zod schema: the same schema types the documents and becomes the collection's `$jsonSchema` validator, synced with its indexes and MongoDB's own collection options, plus a collection that carries the driver's own methods, with pagination, soft delete, optimistic locking and transactions — and an application's whole MongoDB wiring in one object: `defineMongo` and `openMongo` give `mongo.db.users` typed on the driver's own `Db`, with the actor, the session, GridFS buckets and transactions carried for you |
| [`@softistx/mongo-backup`](packages/mongo-backup) | MongoDB for `@softistx/backup`: a full backup read at one cluster time, incremental and differential ones from the change stream, and a restore that lands each collection whole or not at all, into the same database or another |
| [`@softistx/mongo-meilisearch`](packages/mongo-meilisearch) | keeps Meilisearch indexes in step with MongoDB collections, one or every collection a Mongo wires: a transform typed by both definitions, a full reindex, and a change stream that resumes where it stopped |
| [`@softistx/postgres-backup`](packages/postgres-backup) | PostgreSQL for `@softistx/backup`: a database read from one snapshot with `pg_dump`, restored with `pg_restore` into an empty or new database and counted back, with a ready-made rotation, restore drill and safe restore, PostgreSQL 15 to 19 |
| [`@softistx/redis`](packages/redis) | Redis on Bun's own client: one connection shared per URI, typed caches and channels, a lock that is safe to release, rate limits and idempotent operations checked by one atomic script each, timed by the Redis server's clock, and an application's whole Redis wiring in one object — `defineRedis` and `openRedis` give `redis.cache.users` with the deployment's prefix in front of every key, plus the lock, the health check and the subscriptions it closes |
| [`@softistx/s3`](packages/s3) | S3 on Bun's own client: a bucket described once, keys built by a typed function, uploads refused before they are sent, and presigned URLs from the same definition |
| [`@softistx/scan`](packages/scan) | A ClamAV client on Bun that streams: a verdict as data (clean, infected, unscannable), and a scanner that cannot answer is an error, never clean. A fake scanner and the EICAR test file in `/testing` |

Each package's README, its package page, shows how to use it, then documents
every function, class and type it exports in its **API** section.

`@nxgt/redis-kit`, `@nxgt/redis-guard`, `@nxgt/mongo-kit` and `@nxgt/mongo-search-kit` were folded into `@softistx/redis` (the first two), `@softistx/mongo` and `@softistx/mongo-meilisearch`; their last versions stay on npm, deprecated.

The packages are public on npm under `@softistx` (they were `@nxgt/*` on npm, deprecated there): `bun add @softistx/<name>` needs no registry setting and no token.

`examples/` holds applications built on them, which are not published:
[`examples/hono-api`](examples/hono-api) is a Hono API on `@softistx/mongo`'s wiring
whose routes come from an OpenAPI spec, and
[`examples/mongo-backup-job`](examples/mongo-backup-job) a scheduled MongoDB
backup on `@softistx/backup` and `@softistx/mongo-backup`: a full backup weekly,
incrementals in between, each verified, the rotation, and a restore drill.

## Development

Bun 1.5.0.

```sh
bun install
bun run build        # first: exports point at dist/
bun run typecheck
bun run test         # PostgreSQL in process (PGlite), a real Meilisearch and a real mongod: no Docker
bun run verify:artifacts
./node_modules/.bin/biome check --write
```

A change under `packages/` needs a changeset (`bun changeset`). Merging to
`develop` opens a "Version packages" PR, and merging that PR publishes.
[docs/agents/](docs/agents/) explains why each of these steps exists.

## License

[MIT](LICENSE), for every package.
