# Layering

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
  `peers-and-subpaths.md`): `workspace:^` in `peerDependencies` with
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
