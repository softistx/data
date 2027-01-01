# Tests

## Tests

- **Specs run against PostgreSQL, not a mock**: PGlite, in memory, one per
  spec file (`test/db.ts`), emptied between tests. The DDL is plain SQL in
  `test/schema.ts`, next to the Drizzle tables, with named constraints the
  specs assert on. No drizzle-kit.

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
