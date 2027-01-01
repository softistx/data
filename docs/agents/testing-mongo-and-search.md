# Specs on mongod, Meilisearch and PostgreSQL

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
