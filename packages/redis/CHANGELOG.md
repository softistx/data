# @softistx/redis

## 0.25.1

### Patch Changes

- [#561](https://github.com/softistx/data/pull/561) [`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change.

## 0.25.0

### Minor Changes

- [#550](https://github.com/softistx/data/pull/550) [`78155be`](https://github.com/softistx/data/commit/78155bee3fc786738c3edb34ebeff9876fe8b493) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `add` and `addMany` are bounded: after `enqueueTimeoutMs` (10 000 ms by default) with no answer from Redis they reject with a `QueueError` of code `ENQUEUE_TIMEOUT`, where they used to wait as long as the client did. Set it on the binding (`bindQueue(client, definition, { enqueueTimeoutMs })`, or `enqueueTimeoutMs` on a `defineRedis` instance, for its wired queues) or per call (`add(data, { enqueueTimeoutMs })`, `addMany(items, { enqueueTimeoutMs })`). The command was sent and may still run: retry with the same `id` or dedupe key.

## 0.24.4

### Patch Changes

- [#539](https://github.com/softistx/data/pull/539) [`5b15201`](https://github.com/softistx/data/commit/5b15201a5f710a170667dbb5d2b5c06df69c04b8) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Accept `redis-memory-server` 0.18 as the optional peer of `@softistx/redis/testing`
  (`>=0.17.1 <0.19`).

## 0.24.3

### Patch Changes

- [#532](https://github.com/softistx/data/pull/532) [`3e28cc3`](https://github.com/softistx/data/commit/3e28cc35be2edbc7535224f2fa24b8766e80071a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Queues: `keepCompleted` and `keepFailed` ages are now applied by every worker
  claim, not only when another job settles the same way. On a quiet queue a
  finished job past its age, payload included, is deleted within seconds while a
  worker runs (at most 100 per set per claim). `localQueues` does the same. With
  no worker running, nothing is trimmed. No option or behaviour of a call changes.

## 0.24.2

### Patch Changes

- [#470](https://github.com/softistx/data/pull/470) [`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Publish on npmjs with public access: no token or scope mapping is needed to install.

## 0.24.1

### Patch Changes

- [#450](https://github.com/softistx/nxgt-data/pull/450) [`1c8a020`](https://github.com/softistx/nxgt-data/commit/1c8a02092e70054d05da5ddff64c4d03873396d2) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Queue workers recover after Redis restarts with `background` set: a worker replaces its waiting connection once Bun has given it up, instead of emitting `error` about once a second after `onUp` and never waiting on its queue again.

## 0.24.0

### Minor Changes

- [#437](https://github.com/softistx/nxgt-data/pull/437) [`207f84e`](https://github.com/softistx/nxgt-data/commit/207f84e535e4105d3b14e57bd1a527f578f62d8e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `connectRedis` now rejects with a `RedisError` of code `URI_CONFLICT` (empty `key`, the URI never in the message) when a URI is already connected with other options, instead of a plain `TypeError`, so a caller can check `error instanceof RedisError && error.code === 'URI_CONFLICT'` rather than match the message. The message is unchanged.
  
  Behaviour change: a catch that tests `instanceof TypeError` for this case no longer matches; test the code instead. Nothing else changes.

## 0.23.0

### Minor Changes

- [#430](https://github.com/softistx/nxgt-data/pull/430) [`307bbfc`](https://github.com/softistx/nxgt-data/commit/307bbfcca5cdfec76f0a3efb9182d746d6c6c9a3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Fix `subscribe` and `redis.channels.<key>.subscribe` no longer delivering after a Redis restart or an outage longer than Bun's reconnect budget. They now go through the shared, reconnecting subscriber behind `createRawSubscriber`: one connection per client, SUBSCRIBE again after a drop, each message decoded and checked with the channel's schema before the handler, decode errors and handler throws to `onError(error, raw)`.
  
  New `SubscribeOptions`: `onConnectionError(error)` receives the shared connection's errors (default `console.error`), and `signal` bounds the wait for SUBSCRIBE and closes the subscription when aborted. `redis.close()` during a pending `channels.<key>.subscribe` rejects it with a `CLOSED` `RedisError`.
  
  Behaviour changes:
  
  - A boot that used to fail because Redis was down now resolves: `subscribe` resolves once SUBSCRIBE went through, or once Bun's reconnect budget is spent (about 10–30 s with the default `maxRetries`), then listens as soon as Redis is back. Pass `signal` to bound it.
  - `publish`'s count drops: two subscriptions to one channel on one client share one connection and count once.
  - Connection errors are reported through `onConnectionError`.

### Patch Changes

- [#434](https://github.com/softistx/nxgt-data/pull/434) [`9732e34`](https://github.com/softistx/nxgt-data/commit/9732e3475b77a073474b1c74a8003d66b605d2be) Thanks [@SteveGT96](https://github.com/SteveGT96)! - fix(redis): the raw subscriber keeps one listener per channel after its first restore. The first `onconnect` restore subscribed again without dropping the first listener, which stayed on the connection, inert, with one extra SUBSCRIBE per channel. `close()` also closes a connection that opens after its one-second wait, and `redis.close()` closes the subscriptions in parallel, so N channels no longer take about N seconds while Redis is down.

## 0.22.0

### Minor Changes

- [#424](https://github.com/softistx/nxgt-data/pull/424) [`02255ea`](https://github.com/softistx/nxgt-data/commit/02255ea91a1491b145592a6c7906c1050ab6be8d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `consumeRateLimit(client, { key, limit, per, burst?, cost?, timeoutMs?, name? })`, a rate limit consumed with its policy given per call, for a store whose limit comes with each call. It runs the same GCRA script as `bindRateLimit(…).consume` and answers the same `LimitResult`; `bindRateLimit` and it now share one implementation. The `CallLimit` type is exported.

- [#425](https://github.com/softistx/nxgt-data/pull/425) [`17dd160`](https://github.com/softistx/nxgt-data/commit/17dd16035466b1b3c46c6bfaf004b447f7715b07) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add a raw string cache: `defineRawCache({ name })` and `bindRawCache(client, definition)` give `get` (the string, or `undefined`), `set(key, value, { ttlMs })` (`PX` when `ttlMs` is given, no expiry otherwise) and `delete`, under `<name>:<key>`. No schema and no JSON, so a plain string written by another writer reads as itself.

- [#427](https://github.com/softistx/nxgt-data/pull/427) [`08f8d07`](https://github.com/softistx/nxgt-data/commit/08f8d079b6162686081446aa8ff492407d23378c) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add dynamic raw channels: `createRawSubscriber(client, { onError? })` gives one shared subscriber connection for channel names known at runtime, with ref-counted SUBSCRIBE/UNSUBSCRIBE, async handlers, `{ signal }`, subscribing again after a reconnect or an outage longer than Bun's retries, and connection errors reported to `onError(error, { channel?, raw? })`; `publishRaw(client, name, raw)` publishes a string as it is. A closed subscriber refuses `subscribe()` with the new `RedisError` code `CLOSED`.

## 0.21.1

### Patch Changes

- [#416](https://github.com/softistx/nxgt-data/pull/416) [`5bb5033`](https://github.com/softistx/nxgt-data/commit/5bb5033b40eaf23e7728d2d8d85dda5711eff1c8) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `@softistx/redis` is now public on npmjs (`publishConfig` points at `https://registry.npmjs.org`, `access: public`). Install it with `bun add @softistx/redis`; no registry setting or token is needed any more. The code and the API are unchanged.

## 0.21.0

### Minor Changes

- [#408](https://github.com/softistx/nxgt-data/pull/408) [`538b6be`](https://github.com/softistx/nxgt-data/commit/538b6be790ce8bf7216cd48d42319b0af8bbdb21) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add typed Redis Streams: `defineStream` and `bindStream` give `append` (XADD under a `MAXLEN` cap, with an optional `ttl`), `range` (XRANGE and XREVRANGE with bounds and count), `read` (XREAD, blocking on its own connection), `follow` (replay then tail live, without gap or duplicate), `trim`, `expire`, `length` and `delete`. Entries are checked against a Zod schema on write and on read.

## 0.20.0

### Minor Changes

- [#401](https://github.com/softistx/nxgt-data/pull/401) [`f97c5da`](https://github.com/softistx/nxgt-data/commit/f97c5da0c1e4bac9713d07c44ba176c1d59275b0) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `localQueues({ queues })`: the `defineQueue` definitions bound to an in-process scheduler, with no Redis, for a development run, a spec or a single-process app. It gives `{ queues, close() }`, and each `queues.<name>` has the surface of `redis.queues.<name>`: `add` and `addMany` (`id` dedupe, `delay`, `at`, `priority`, `debounce`, `throttle`), `work` (attempts, backoff, `JobError`, timeouts, `job.step`, `job.key`, `idle`, events), `get`, `list`, `counts`, `pause`, `resume`, `retry`, `remove`, `cancel`, `finished`, and static and runtime `schedules` (`every`, `cron` with `timezone`). A queue's `rateLimit` is not applied locally, and nothing is shared with another process. Fixes [#400](https://github.com/softistx/nxgt-data/issues/400).

## 0.19.0

### Minor Changes

- [#398](https://github.com/softistx/nxgt-data/pull/398) [`2ede32f`](https://github.com/softistx/nxgt-data/commit/2ede32f76097c901e7ed3437d3f6e2a8785d45a2) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `defineUniqueCounter` and `bindUniqueCounter`: approximate distinct counts on a Redis HyperLogLog, with `add` (PFADD), `count` over one or several keys (PFCOUNT), `merge` (PFMERGE) and `delete`, keys built from a name and a typed function, and an optional ttl set atomically with each write. Bound by hand, like quotas. Fixes [#397](https://github.com/softistx/nxgt-data/issues/397).

## 0.18.1

### Patch Changes

- [#388](https://github.com/softistx/nxgt-data/pull/388) [`b19b97a`](https://github.com/softistx/nxgt-data/commit/b19b97a60b9fbce5cf1c232ca367bf105ba152b9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A queue worker started on a client that `openRedis` connects in the background now waits for the connection before its first command, instead of emitting an `ERR_REDIS_CONNECTION_CLOSED` error event at startup.

## 0.18.0

### Minor Changes

- [#383](https://github.com/softistx/nxgt-data/pull/383) [`0afcfe2`](https://github.com/softistx/nxgt-data/commit/0afcfe29e75437390a14f1bf9d0d20b0ede60bd2) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `defineQuota` and `bindQuota`: a counter per key and calendar window (`'utc-day'` or a length in milliseconds) with a cap. `reserve` counts atomically and refuses without counting, `enforce` throws the new `GuardError` code `QUOTA_EXCEEDED`, `peek` reads, `release` gives units back to the window they were reserved in, `reset` empties the current one. The window comes from the Redis server's clock.

- [#382](https://github.com/softistx/nxgt-data/pull/382) [`24194ca`](https://github.com/softistx/nxgt-data/commit/24194ca5a937ef51bb47016093ae5516a5f580a9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `startTestRedis` tries again with a new port when another process took the one it chose ("Port N already in use"), and `retryOnBusyPort` is exported from `@softistx/redis/testing` for any other in-memory server (a MongoDB, say). Any other error is still thrown at once.

## 0.17.0

### Minor Changes

- [#373](https://github.com/softistx/nxgt-data/pull/373) [`d5da252`](https://github.com/softistx/nxgt-data/commit/d5da252493e075b0c2f5bb4cb35ba782275d62bd) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `definePresence`: the members of a key, each with its own ttl and data.
  `redis.presence.<name>` has `join`, `refresh`, `leave` and `list` (lapsed members
  are pruned atomically), each one Lua script on a sorted set and a hash in one
  hash slot, under the instance's prefix. `localPresence({ presence })` is the
  same API in-process, for a test or a deployment without Redis. The
  "nothing wired" refusal now also names presence.

## 0.16.1

### Patch Changes

- [#370](https://github.com/softistx/nxgt-data/pull/370) [`5c94719`](https://github.com/softistx/nxgt-data/commit/5c94719def1089175d1a48b18f5aae15e9cd265d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Split the background connect into a close watch and a connect retry, and take a close notice as an outage only when the client reports itself closed. No change for consumers.

## 0.16.0

### Minor Changes

- [#366](https://github.com/softistx/nxgt-data/pull/366) [`4db274b`](https://github.com/softistx/nxgt-data/commit/4db274b74acf3e1c170a876cd62a83bb12d7b9c1) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Keep retrying a connection that drops after it was established. The background connect of 0.15.0 retried only the first connection; one that dropped later was left to Bun's client, which gives up after `maxRetries` and then throws `RedisError` on every call until the process restarts. `openRedis` (for a client it connects in the background) and `connectInBackground` now start over, with the same backoff, each time Bun gives a connection up, so a Redis restarted for longer than `maxRetries` is reached again with no new `connect()` and no `maxRetries: 1_000_000`. `onDown` and `onUp` fire once per outage. `stop()`, `redis.close()` and `client.close()` end the retries; a handler already set on the client's `onclose` keeps being called. Non-breaking.

## 0.15.0

### Minor Changes

- [#363](https://github.com/softistx/nxgt-data/pull/363) [`1a6ea2b`](https://github.com/softistx/nxgt-data/commit/1a6ea2b9210352d8bf27c57f156c4271418b2752) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Retry the background connect until Redis answers. Bun's client never retries a first `connect()` that failed, so an application started before Redis (a host reboot) saw `RedisError` on every queue worker and rate-limit call until it restarted. `openRedis` now connects a handed-in `client` that is not connected yet, in the background, with a backoff (200 ms doubling to 5 s), and an instance's new `background: { onDown, onUp, backoff }` reports the down and up transitions once each. `redis.close()` stops the retries. New `connectInBackground(client, options)` for a client used without `openRedis`, and types `BackgroundConnectOptions` and `BackgroundConnection`. Non-breaking: a caller that still calls `client.connect()` itself is unaffected, a connected client is left alone, and `background` beside a `uri` is a `TypeError`.

## 0.14.0

### Minor Changes

- [#344](https://github.com/softistx/nxgt-data/pull/344) [`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The package moved from `@nxgt/redis` (npm) to `@softistx/redis` on GitHub Packages, private. Nothing in the API changed: replace `@nxgt/redis` with `@softistx/redis` in your imports and `package.json`, and add the `@softistx` scope to `bunfig.toml` with a token that has `read:packages`. `@nxgt/redis` gets no new version.

## 0.13.0

### Minor Changes

- [#320](https://github.com/softistx/nxgt-data/pull/320) [`b14b6e2`](https://github.com/softistx/nxgt-data/commit/b14b6e266dd375806968bdc4ee4439df4e0304f4) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Keyed streams: `stream(key).ready()` starts the Redis subscription if no read has, and resolves once SUBSCRIBE is confirmed, so a message published after it is heard. It rejects with the subscribe failure.

## 0.12.0

### Minor Changes

- [#298](https://github.com/softistx/nxgt-data/pull/298) [`334b063`](https://github.com/softistx/nxgt-data/commit/334b063b4bcef704d3228d713505f78b61ed2d29) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `onNoLocalReader: 'drop'` to `defineChannel` (with `fallback: 'local'`): when Redis is down and no `stream()` of the process reads the message's key, `publish` resolves with `0` instead of throwing, for fire-and-forget events nobody may be watching. The default, `'throw'`, is unchanged, and a message the schema refuses still throws.

## 0.11.0

### Minor Changes

- [#285](https://github.com/softistx/nxgt-data/pull/285) [`ca9a60b`](https://github.com/softistx/nxgt-data/commit/ca9a60bb0e3ccb66b435c310327748590fd950f2) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `localChannels({ channels })`: binds channel definitions to an in-process transport with the wiring's `publish`, `subscribe`, `stream(key)` and `close()` surface, schema-checked both ways, with no Redis client. For development runs, specs and single-process apps without `REDIS_URL`.

## 0.10.2

### Patch Changes

- [#281](https://github.com/softistx/nxgt-data/pull/281) [`4ee02e4`](https://github.com/softistx/nxgt-data/commit/4ee02e49db0a951f714879ef579ff2303accdd7f) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A keyed stream channel's `close()` (and `redis.close()`) no longer waits for a subscribe attempt still in flight against an unreachable Redis, which took about 31 s. The iterators end at once, and a subscription that resolves late is closed in the background.

## 0.10.1

### Patch Changes

- [#276](https://github.com/softistx/nxgt-data/pull/276) [`1c11442`](https://github.com/softistx/nxgt-data/commit/1c1144287b8c5cdb1b022bc9f2a321ddd02a0e1d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A keyed stream's first `next()` no longer waits for the subscribe attempt: with `fallback: 'local'` and Redis unreachable, a message published locally reaches the reader at once instead of after about 31 s. The subscription opens in the background.

## 0.10.0

### Minor Changes

- [#262](https://github.com/softistx/nxgt-data/pull/262) [`1edb23c`](https://github.com/softistx/nxgt-data/commit/1edb23c11db98bb9ca54868afeedfe9296af8140) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add keyed async-iterator streams to wired channels. A `defineChannel` takes an optional `key(message)` selector, and `redis.channels.<name>.stream(key, { bufferSize? })` returns an `AsyncGenerator` of the messages with that key, usable directly as a GraphQL subscription `subscribe` result. The process opens one Redis subscription per channel, on the first read, fans it out in memory and closes it when the last iterator leaves. `return()`, `throw()` and `Symbol.asyncDispose` release an iterator at once, even while it is waiting. A slow reader loses its oldest messages past `bufferSize` (256, a whole number of at least 1). A failed subscribe is retried by the next iterator. With `fallback: 'local'` on the definition (off by default), a `publish` that fails on the transport reaches this process's iterators of its key instead of throwing; a message the schema refuses still throws. `channel.close()` stops every stream; `redis.close()` does too. `isChannel` now accepts a definition that carries a `key` function.

## 0.9.3

### Patch Changes

- [#243](https://github.com/softistx/nxgt-data/pull/243) [`28f61e6`](https://github.com/softistx/nxgt-data/commit/28f61e6b081e887df899a50b386969e97d88b307) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `queue.get` and `queue.list` no longer show `NaN` for a job hash written by something else: a hash with an `attempt`, `attempts` or `priority` missing or not whole digits, or a `progress` that is not finite, is `undefined` (skipped by `list`), as a hash with no known `state` already was.

## 0.9.2

### Patch Changes

- [#230](https://github.com/softistx/nxgt-data/pull/230) [`21b08cb`](https://github.com/softistx/nxgt-data/commit/21b08cb16064e22e9efeda19d50a7144d409b75a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The refusal of a queue that shares its name with a cache, a rate limit or an idempotency no longer says they would share every key in Redis, which a queue's `queue:{<name>}:` keys do not: it says one name means one thing on an instance.

## 0.9.1

### Patch Changes

- [#227](https://github.com/softistx/nxgt-data/pull/227) [`0d25246`](https://github.com/softistx/nxgt-data/commit/0d2524693c88daa009289177cfcb1150b4b0f2fc) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The roadmap lists the queue under Shipped in 0.9.0, and the guide's benchmark names 0.9.0 as the version measured.

## 0.9.0

### Minor Changes

- [#214](https://github.com/softistx/nxgt-data/pull/214) [`71e82fd`](https://github.com/softistx/nxgt-data/commit/71e82fd0702a89cf6af76cc9aeec92d4c3996781) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A queue: `defineQueue` and `bindQueue` — jobs typed by a schema, delays, priorities, at-least-once workers with leases, retries with backoff, retention and inspection.

- [#220](https://github.com/softistx/nxgt-data/pull/220) [`1432ac3`](https://github.com/softistx/nxgt-data/commit/1432ac39c0817d3d836a2949120a14a55072beeb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Queue flow control. `pause()` and `resume()` stop and restart every worker of a queue, running jobs finishing as they go, and `counts()` gains `paused`. A queue's `rateLimit: { limit, per, burst? }` caps how many jobs start per span across every worker of every process, counted by the same GCRA as `defineRateLimit`. `add` and `addMany` take `debounce: { key, wait }` (jobs added under one key collapse into one that runs `wait` after the last, replacing the data of a job that has not started) or `throttle: { key, window }` (the first add under a key wins for `window`, later ones answer its id with `deduplicated: true`). Each is refused with a `TypeError` when combined with `id`, with each other, or (for `debounce`) with `delay` or `at`. New types: `QueueRateLimit`, `QueueRate`, `DebounceOptions` and `ThrottleOptions`.

- [#222](https://github.com/softistx/nxgt-data/pull/222) [`3569833`](https://github.com/softistx/nxgt-data/commit/35698336cd99643f92e937ee31188d1617aa83ec) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A queue's jobs can be grouped. `defineQueue({ groups: {} })` gives each group fair turns, and `groups: { concurrency: n }` also caps the jobs of one group that run at once, across every worker. `add(data, { group })` and `addMany` items take the group name (no `:` or braces); jobs without one form a default group with no cap, and `get` shows `group` for a named one, and the resolved `QueueGroups` type is exported beside `QueueGroupsInput`. A claim serves the groups in round-robin, the most urgent job first within a group, so one tenant cannot hold up the others, and workers do not spin while every ready job sits in a full group. `group` on a queue defined without `groups` is a `TypeError`.
  
  Every queue now writes a marker, `queue:{<name>}:groups:mode`. A process whose definition disagrees with it on `groups` or on `concurrency` gets a `QueueError` with the new code `GROUPS_MISMATCH` and writes nothing. To change modes, drain the queue and `DEL` the marker.

- [#215](https://github.com/softistx/nxgt-data/pull/215) [`817fbad`](https://github.com/softistx/nxgt-data/commit/817fbad6504702bca8af2193f6535a3716cc7594) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Queue jobs return a typed result; `add` gives a handle with `finished()` and `cancel()`; a job has a `timeout`, an `AbortSignal` and `progress()`; workers emit typed events and have `idle()` and `close({ grace })`.

- [#224](https://github.com/softistx/nxgt-data/pull/224) [`7cc1634`](https://github.com/softistx/nxgt-data/commit/7cc16346405f30c5153c12e69b11743c5903db97) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A worker that closes gives back the jobs a claim still in flight took for it: they are `waiting` again at once, with their attempt and group slot returned, instead of waiting out a lease.

- [#219](https://github.com/softistx/nxgt-data/pull/219) [`4b59a39`](https://github.com/softistx/nxgt-data/commit/4b59a390a2d79749f1da14f55c05a69bd9f9d928) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `retry(id, { fresh: true })` clears a failed job's stored step values, so every `job.step` runs again; `retry(id)` still resumes after the last finished step. `job.key(name)` is the same either way. A `fresh` that is not `true` or `false` is a `TypeError`. New type: `RetryOptions`.

- [#221](https://github.com/softistx/nxgt-data/pull/221) [`2f89016`](https://github.com/softistx/nxgt-data/commit/2f8901683a2f5fef45abff673f48e5abca9ba4da) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Queues run recurring jobs. A schedule is a five-field cron with an optional IANA time zone, or an `every` interval, and it is declared in `defineQueue({ schedules })` or managed at run time with `queue.schedules.upsert`, `remove` and `list`. A worker fires each schedule that is due as the job `schedule:<id>:<ms>`, exactly once across processes, and an outage fires the missed occurrence once rather than once per missed tick. Static schedules are synced once per client per process, when the first worker of a queue starts: one that leaves the definition is removed, and runtime schedules are never touched. Schedules fire while a queue is paused, and nothing fires while no worker runs.
  
  A job id given to `add` cannot start with `schedule:`, which names scheduled occurrences.

- [#216](https://github.com/softistx/nxgt-data/pull/216) [`8fc58bb`](https://github.com/softistx/nxgt-data/commit/8fc58bb272eba9b39a28e6edc77c1a993c8e3bfd) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Queue handlers get durable steps: `job.step(name, fn)` commits a side effect's value once per job, fenced against a stale worker, so a retry gets the stored value back instead of running `fn` again. `fn` may still run more than once (a crash, or a lease lapsing mid-step), so `job.key(name)` gives a stable idempotency key to hand downstream.
  
  A queue name cannot hold `:`, so `job.key` is unambiguous: `defineQueue` throws a `TypeError` for one.
  
  `StepOptions` is exported. `finished({ timeout })` is a hard bound: it rejects `WAIT_TIMEOUT` on time even when a connection hangs.

- [#218](https://github.com/softistx/nxgt-data/pull/218) [`6dc386a`](https://github.com/softistx/nxgt-data/commit/6dc386a7f7de81dad51f84f53ace345fc7ddb906) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Queues are wired like caches and guards: `defineRedis({ queues })` (and `openRedis`) gives `redis.queues.<key>` under the deployment's prefix, and `redis.close({ grace })` closes their workers first. Once the Redis is closed, a queue refuses `add`, `addMany`, `work` and `finished` (pending ones too) with `QueueError` `CLOSED`; admin calls (`get`, `list`, `counts`, `retry`, `remove`, `cancel`) still pass through. Two things are refused when queues are wired: a prefix with braces, and a queue name shared with a cache, a rate limit or an idempotency. `job.key` carries the prefix: `<prefix>:<queue>:<id>:<step>`.

## 0.8.0

### Minor Changes

- [#201](https://github.com/softistx/nxgt-data/pull/201) [`7446b9f`](https://github.com/softistx/nxgt-data/commit/7446b9fbed5d21d35f98e5c7d4fec0606ac78902) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `@nxgt/redis/testing` and a per-call deadline for the guards.
  
  - `@nxgt/redis/testing` exports `startTestRedis(options?)`, which starts a real Redis for a suite on a free port and resolves to `{ uri, reset, stop }` (`reset` is `FLUSHALL`; a second `stop` does nothing), `buildTestRedis(options?)`, which builds it ahead of the suite and resolves to the `redis-server` path, and `TEST_REDIS_VERSION` (7.4.1). `$REDIS_BIN`, or `{ binary }`, names a `redis-server` to run instead, and nothing is built; `{ version, downloadDir }` choose the build. `redis-memory-server` (`>=0.17.1 <0.18`) is a new **optional** peer, used by this subpath alone: install it as a devDependency where a suite imports it. An application that never imports `/testing` installs nothing new.
  - `consume`, `enforce` and `peek` take a third argument, `{ timeoutMs }`, and `run` takes `timeoutMs` beside `fingerprint` and `wait`. When Redis has not answered within it, the call rejects with `GuardError` code `TIMEOUT` (new in `GuardErrorCode`), naming the definition, never the key. The command is not withdrawn: a timed-out `consume` or `enforce` may still count its cost, and a `run` whose store timed out may still store its result. A `run` whose key-taking timed out sends a release behind it, so a key the late script took is given back. A `timeoutMs` that is not a whole number of 1 or more rejects with a `TypeError` before anything is sent. New type: `LimitCallOptions`.

## 0.7.2

### Patch Changes

- [#199](https://github.com/softistx/nxgt-data/pull/199) [`8a288ae`](https://github.com/softistx/nxgt-data/commit/8a288ae71d014c5637cf2ddb8a83053a8a3b6292) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Accept TypeScript 7 as a peer: the `typescript` peer range is now `^6.0.3 || ^7.0.0`.

## 0.7.1

### Patch Changes

- [#197](https://github.com/softistx/nxgt-data/pull/197) [`0895cc1`](https://github.com/softistx/nxgt-data/commit/0895cc1735181ba6ee624534b052f794d801433a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The declaration files now import each other with a `.js` extension, so a project with `moduleResolution: "nodenext"` (or `node16`) sees every export. Before, a name re-exported through a relative module was missing there (TS2305), as `@nxgt/mongo`'s were.

## 0.7.0

### Minor Changes

- [#186](https://github.com/softistx/nxgt-data/pull/186) [`142488c`](https://github.com/softistx/nxgt-data/commit/142488cc7c5b833ca138bfe9ad6b9d99bf4f08d8) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Bound caches, rate limits and idempotency expose their `definition`, read-only: `redis.limits.api.definition.limit`, `.per`, `.ttl`, `.lease`. A consumer handed a bound guard no longer needs the definition passed a second time. Bound by hand it is the given definition; wired through `openRedis` it is a frozen copy with the prefix in its name, so `definition.name` is the name actually written. A wired channel carries it too. Additive: the bound types stay as loose in their parameter as before, so `BoundRateLimit<{ ip: string }>` still assigns to `BoundRateLimit<unknown>`.

## 0.6.0

### Minor Changes

- [#184](https://github.com/softistx/nxgt-data/pull/184) [`6dc92d3`](https://github.com/softistx/nxgt-data/commit/6dc92d3f9c3ff385f91a0cc1c1337d25a2ac63b4) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Rate limits and idempotency are wired by `defineRedis` and `openRedis`, the way caches and channels are. Hand `defineRedis` the modules that export them — `limits: { login }` from `defineRateLimit`, `idempotency: { orders }` from `defineIdempotency`, as `import * as` gives them — and `openRedis` binds each to its instance's client under that instance's `prefix`, typed from the configuration: `redis.limits.login.enforce({ ip })`, `redis.idempotency.orders.run({ user, key }, () => placeOrder())`, or `redis.instances.<name>.limits…` with several instances (`redis.limits` is `never` then, as `redis.cache` is). Each slot keeps only its own kind, as `caches` and `channels` do, so one module that exports several kinds can be passed as every slot. One definition under two keys is refused as a cache is, and so is one name shared by a cache, a rate limit and an idempotency on one instance (they all write `<name>:<key>`; channels are exempt) — at run time, comparing names. An instance that wires nothing now says `wires no cache, no channel, no rate limit and no idempotency` — the message changed, its meaning did not. A `defineIdempotency` definition under `caches` was wired as a cache at run time and is now skipped, so the run time matches the types. `InstanceConfig` takes two more type parameters, `Li` and `Id`, which default to `object`, so a written `InstanceConfig<A, B>` still compiles.
  
  A guard bound through the wiring writes `<prefix>:<name>:<key>`; one bound by hand with `bindRateLimit` or `bindIdempotency` writes no prefix, and still does. **An application that moves from by hand to wired, with a `prefix`, starts on new keys:** every rate-limit bucket starts full again and an idempotency record the old code wrote is not replayed. New exports: `LimitsOf`, `IdempotencyOf`, `LimitsIn`, `IdempotencyIn`, `LimitScope`, `IdempotencyScope`, `SoleLimits` and `SoleIdempotency`.

## 0.5.0

### Minor Changes

- [#181](https://github.com/softistx/nxgt-data/pull/181) [`050352e`](https://github.com/softistx/nxgt-data/commit/050352ef73db1f43f7ea3267ec730ba2bf340af3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The rate limits and the idempotency of `@nxgt/redis-guard` are now in this package, exported from the root and **not renamed**. New exports: `defineRateLimit`, `bindRateLimit`, `defineIdempotency`, `bindIdempotency`, and the error `GuardError` with its codes `GuardErrorCode` (`RATE_LIMITED`, `COST`, `IN_PROGRESS`, `MISMATCH`, `INVALID`, `LEASE_LOST`). The types come with them: `RateLimitDefinition`, `BoundRateLimit`, `LimitResult`, `IdempotencyDefinition`, `BoundIdempotency`, `Idempotent` and `RunOptions`. Each takes any Bun `RedisClient` — the `client` of a connection or of `openRedis`, or your own — and every message is what `@nxgt/redis-guard` 0.3.2 gave. `GuardError` stays its own class, apart from `RedisError`. Nothing existing changes. The guides, the troubleshooting entries and the roadmap moved here with it, and the README has a section on each. A cache definition and an idempotency definition are no longer assignable to each other — `bindCache(client, someIdempotency)` and `bindIdempotency(client, someCache)` were compile errors waiting to be `WRONGTYPE` at run time: `CacheDefinition` declares `lease?: never`, and `IdempotencyDefinition` has a required `lease`, which `defineIdempotency` fills with 10 000 when it is left out. A definition built by hand, not through `defineIdempotency`, must now carry its `lease`.

## 0.4.1

### Patch Changes

- [#179](https://github.com/softistx/nxgt-data/pull/179) [`72b07dd`](https://github.com/softistx/nxgt-data/commit/72b07dd34af44d41a923baac3d039775cd51b552) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The wiring guide compares with `@nxgt/mongo`'s `openMongo`, not the folded `@nxgt/mongo-kit`.

## 0.4.0

### Minor Changes

- [#172](https://github.com/softistx/nxgt-data/pull/172) [`afec9ae`](https://github.com/softistx/nxgt-data/commit/afec9ae19ab4d0fbb9af66134895c23f87425433) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The Redis wiring of `@nxgt/redis-kit` is now in this package. New exports: `defineRedis`, which checks a configuration of one or several Redis instances and freezes it without connecting to anything, and `openRedis`, which opens the clients and gives back a `Redis` whose `cache` and `channels` scopes carry every definition typed under the key it is exported as — `redis.cache.users.remember(…)`, `redis.channels.created.publish(…)` — with the deployment's `prefix` in front of every key, channel and lock, plus `lock`, `ping`, `clients` and a `close()` that closes the subscriptions nobody closed before the clients it opened. The types come with them: `Redis`, `RedisOf`, `RedisConfig`, `RedisConfigInput`, `RedisLockOptions`, `InstanceConfig`, `InstanceName`, `InstancesOf`, `CachesIn`, `CachesOf`, `ChannelsIn`, `ChannelsOf`, `BoundChannel`, `CacheScope`, `ChannelScope`, `InstanceScope`, `PayloadOf`, `SoleCache`, `SoleChannels` and `SoleInstance`.
  
  It is what `@nxgt/redis-kit` shipped, renamed: `connectKit` is `openRedis`, `defineConfig` is `defineRedis`, `RedisKit` is `Redis`, `KitOf` is `RedisOf`, `KitConfig` and `KitConfigInput` are `RedisConfig` and `RedisConfigInput`, `KitLockOptions` is `RedisLockOptions`. The messages follow: they begin `defineRedis:` and `openRedis:`, and the two that named a call read `cache: this Redis holds 2 Redis instances, …` and `lock: this Redis has no instance named "…"`. Nothing existing changes.

## 0.3.2

### Patch Changes

- [#143](https://github.com/softistx/nxgt-data/pull/143) [`85573aa`](https://github.com/softistx/nxgt-data/commit/85573aa3af6ac1863bd87a68f0fc5fda90c000bb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Build and type-check under a stricter `tsconfig` — `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals` and the rest — so the published declarations compile under any of them in an application. One thing the built JavaScript does differently: class fields are defined as JavaScript defines them (`useDefineForClassFields`), so an error's fields are its own properties from construction, listed in the order they are declared. Their values are unchanged, and `GuardError.retryAfter` is still absent when it was not given.

## 0.3.1

### Patch Changes

- [#109](https://github.com/softistx/nxgt-data/pull/109) [`546eceb`](https://github.com/softistx/nxgt-data/commit/546eceb7234bce77b1c03ec10fde02ac7b60cb5a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The troubleshooting entry for `Argument of type 'Date' is not assignable to parameter of type 'string'.` now has a complete Fix snippet. It declares the cache, the bound `seen`, `raw` and `loadRaw` that it used to leave undeclared, so it can be copied and typechecked as it is. The docs say a `z.coerce.number()` field takes any value but still needs its key, and that a whole `z.preprocess` schema takes anything. Both claims are now `@ts-expect-error` and positive cases in the type tests of `@nxgt/redis` and `@nxgt/redis-kit`. Nothing public moved.

## 0.3.0

### Minor Changes

- [#92](https://github.com/softistx/nxgt-data/pull/92) [`6b3d0bc`](https://github.com/softistx/nxgt-data/commit/6b3d0bc497a17d6cb085437572f8a4b3fce685dc) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A cache value is written as the schema accepts it. `set` and a `remember` loader take `z.input` of the cache's schema, so a field with a `.default()` may be left out — `set('u1', { id, email })` where `seats` defaults to 1 — and the default is what gets stored and what every reader gets back; `get` and `remember` still return `z.output`. `BoundCache` gains a third parameter, `I`, defaulting to `T`, and `InputOf<D>` names the written shape. `@nxgt/redis-kit`'s `kit.cache.<key>` is typed through.
  
  **What stops compiling**, only for a schema whose transform changes a type:
  
  - a value read back (the output) passed to `set`. Where input and output share nothing, as with `z.string().transform((s) => new Date(s))`, that already failed at run time; where they overlap, as with `z.string().transform((s) => (s === '' ? null : s))`, it compiled and worked, and now fails with `Argument of type 'string | null' is not assignable to parameter of type 'string'`. Pass the input instead.
  - a `remember` loader that returns the output, such as `async () => schema.parse(raw)` on the string → `Date` schema above: `Type 'Date' is not assignable to type 'string'`. Return the input, `raw`, checked with `schema.safeParse(raw)` if it must be checked at the source; the cache parses it anyway.
  - an explicit `BoundCache<P, ValueOf<D>>` annotation, only where input and output do not overlap, as with string → `Date`: it now wants `BoundCache<P, ValueOf<D>, InputOf<D>>`. With an overlapping transform such as `'' → null` the two-argument annotation still compiles, because method parameters are checked bivariantly, and only a read-back value passed straight to `set` fails.
  
  Schemas with `.default()` only, `.readonly()`, or transforms that add fields are unaffected. Where a field's input is `unknown`, as with `z.coerce.number()`, that field accepts any value but its key is still required; a whole `z.preprocess` schema accepts anything. There, `set` is checked at run time only, by the schema.

## 0.2.0

### Minor Changes

- [#68](https://github.com/softistx/nxgt-data/pull/68) [`2e63c80`](https://github.com/softistx/nxgt-data/commit/2e63c80a3530fb5cc600c2deb2ddc1d1b68bfd19) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The connection failures are a `RedisError` too, with a code.
  
  `RedisErrorCode` gains two: `CONNECTION`, for a `connectRedis` the shared
  client was closed under, and `PING_TIMEOUT`, which `ping` reports on its
  result rather than throwing. Both used to be a bare `Error`, so one class and
  one `code` now cover everything this package refuses; Redis's own failures
  still come back as they are, from Bun's client.
  
  ```ts
  if (error instanceof RedisError && error.code === 'CONNECTION') { … }
  ```
  
  **Neither prints the URI.** `key` is the empty string for both — it names a
  key or a channel, and these are about the connection, not one key. A
  connection string holds the password, and a spec asserts the URI is absent
  from the message.

## 0.1.1

### Patch Changes

- [#66](https://github.com/softistx/nxgt-data/pull/66) [`5c5aa1d`](https://github.com/softistx/nxgt-data/commit/5c5aa1d8b8902c25e9a6a8a12b1ce44834c943f6) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Every package now ships a `docs/` folder, linked from its npm page.
  
  The README stays the short version: what the package is, how to install it,
  and one copy-paste example per area. `docs/` is the long one — a guide page
  per area with the option tables, the defaults, what is returned and what is
  thrown; a `troubleshooting.md` whose headings are the exact error text you
  would paste into a search box, with the line that prevents each one; and a
  `roadmap.md` saying what is coming, and what is deliberately not.
  
  `docs` is named in each package's `files`, so it travels in the tarball
  rather than living only on GitHub.

- [#66](https://github.com/softistx/nxgt-data/pull/66) [`5c5aa1d`](https://github.com/softistx/nxgt-data/commit/5c5aa1d8b8902c25e9a6a8a12b1ce44834c943f6) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `ValueOf<D>` gives a definition's value again, instead of `never`.
  
  `CacheDefinition<P, S>` is **contravariant** in `P` — `key` takes the
  parameters — so under `strictFunctionTypes` a `CacheDefinition<string, …>` is
  not assignable to one of `unknown`. `ValueOf` matched
  `CacheDefinition<unknown, infer S>`, which therefore failed for every
  definition whose key took anything narrower than `unknown`: in practice, all
  of them. It now matches `CacheDefinition<never, infer S>`, the bottom of that
  ordering, so every definition matches.
  
  `ParamsOf` was never affected. Both are now pinned by type tests.

## 0.1.0

### Minor Changes

- [#45](https://github.com/softistx/nxgt-data/pull/45) [`f3b1703`](https://github.com/softistx/nxgt-data/commit/f3b1703e2fd76396c92e84fda4dab771ca6287d4) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Redis on Bun's own `RedisClient`, with no third-party driver: `connectRedis` /
  `closeRedis` sharing one client per URI, `defineCache` / `bindCache` whose key
  is built by a typed function and whose value is checked by its schema both
  ways, `withLock` over `SET NX PX` released by a compare-and-delete script, and
  `defineChannel` / `publish` / `subscribe` typed the same way. Its one error is
  `RedisError`.
