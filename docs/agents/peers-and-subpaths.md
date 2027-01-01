# Peers and testing subpaths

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
