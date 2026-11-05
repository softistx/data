#!/usr/bin/env bun
/**
 * Builds the Redis the specs run against, once, and prints where it is.
 *
 * `@softistx/redis`'s specs run against a real Redis, started per spec file on a
 * free port, with no Docker. Unlike Meilisearch and mongod there is nothing
 * to download: **neither redis/redis nor valkey publishes a prebuilt binary**,
 * so `redis-memory-server` fetches the source and compiles it. What that
 * costs is measured and written down in one place,
 * `packages/redis/test/server.ts`.
 *
 * That is why it is a script and not something a spec does: that build does
 * not belong inside a test's timeout. The package's `test` script runs this
 * first, the same way `@softistx/meilisearch`'s runs `scripts/meilisearch.ts`.
 *
 * The root `test` script runs it too, **before** the packages' suites, which
 * run in parallel: three packages start a Redis, and on a cold cache their
 * three builds compiled into the same directory at once — measured on CI,
 * one `make` deleted the files another was installing ("install: cannot stat
 * 'redis-server'"). Built once first, each package's own run finds it there.
 *
 * It holds no logic of its own — `redisBinary` lives in
 * `packages/redis/test/server.ts`, and the version in
 * `packages/redis/src/testing/test-redis.ts` (see below). Its
 * `$REDIS_BIN` branch is covered by `scripts/redis.spec.ts`.
 *
 * `$REDIS_BIN`, when set, names a `redis-server` to use instead — a system
 * one, or a build for a platform this cannot compile on.
 *
 * `examples/hono-api` and `examples/queue-mails` pin no version of their
 * own: their `test` scripts run this and pass the path it prints to the
 * specs as `$REDIS_BIN`, so their `test/redis.ts` only start the binary
 * they are given.
 *
 * Raise the version in `packages/redis/src/testing/test-redis.ts`
 * (`TEST_REDIS_VERSION`, which `@softistx/redis/testing` ships and
 * `test/server.ts` re-exports as `REDIS_VERSION`), the one place it is
 * pinned: CI keys its cache on the hash of that file, `test/server.ts` and
 * this one.
 */

import { redisBinary } from '../packages/redis/test/server';

if (import.meta.main) {
	console.log(await redisBinary());
}
