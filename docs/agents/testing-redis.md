# Specs on Redis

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
