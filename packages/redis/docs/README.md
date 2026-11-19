# `@softistx/redis` documentation

Redis on Bun's own `RedisClient`. There is no third-party driver to install —
`RedisClient` is built into Bun — which is also why this package does not run
on Node. Its only required peers are `zod` and `typescript`;
`redis-memory-server` is an optional one, for `@softistx/redis/testing` alone.

The same package holds the guards: rate limits, quotas and idempotent operations,
each one atomic script on the server, timed by the server's clock, on any Bun
`RedisClient` — the one `openRedis` opened, or your own.

Start with the **wiring** pages if you want the whole thing in one object —
`defineRedis` and `openRedis`, with every cache, channel, rate limit and idempotency typed under the
name it is exported as — and with the lower-level pages (connections, caches,
locks, pub/sub, queues) for the pieces it is made of. The rate-limit and idempotency
pages are under `guide/guard/`.

| Page | Read it when |
| --- | --- |
| [Wiring: configuration](guide/wiring/configuration.md) | you are describing where Redis is and what is wired on it with `defineRedis`, and deciding what the deployment's prefix should be |
| [Wiring: caches](guide/wiring/caches.md) | you are reading `redis.cache.users`, and want the keys it writes, what `remember` promises, and what the types refuse |
| [Wiring: channels](guide/wiring/channels.md) | one process publishes an event and another reacts to it, and somebody has to close the subscription |
| [Wiring: rate limits and idempotency](guide/wiring/guards.md) | you want `redis.limits.login` and `redis.idempotency.orders`, bound under the deployment's prefix — and are moving from guards bound by hand, whose keys carry none |
| [Wiring: locks and health](guide/wiring/locks-and-health.md) | a job must run once, or a health route has to say whether Redis answers |
| [Wiring: instances and closing](guide/wiring/instances.md) | an application talks to more than one Redis, or you are deciding who closes which client |
| [Connections](guide/connections.md) | you are opening a client, sharing it between modules, checking its health, or closing it on shutdown |
| [Caches](guide/cache.md) | you want a value kept for a while, keyed by what identifies it and checked against a schema both ways; or plain strings with a lifetime in milliseconds, with `defineRawCache` |
| [Locks](guide/locks.md) | one job, one worker: a cron that must not run twice, a migration, anything that must happen once |
| [Pub/sub](guide/channels.md) | one process publishes an event and others react to it, with the payload typed by a schema, or raw strings on runtime-named channels over one reconnecting subscriber |
| [Presence](guide/presence.md) | you want to know who is currently at something — viewers of a document, users in a room — where each member expires on its own unless it keeps refreshing, with `definePresence`, `join`, `refresh`, `leave`, `list`, and `localPresence` without Redis |
| [Unique counts](guide/unique-counts.md) | you want the approximate number of distinct users or clients per day or hour, cheaply, with `defineUniqueCounter`, `add`, `count` and `merge` |
| [Streams](guide/streams.md) | you want an append-only log per room or job that late readers can replay and live readers can follow: `defineStream`, `append` under a cap, `range`, a blocking `read`, `follow`, `trim` and `expire` |
| [Queues](guide/queues.md) | work must happen but not in the request that asked for it, and must not be lost: adding jobs (`delay`, `at`, `priority`, `id`), the worker and `concurrency`, running at least once, retries and `JobError`, durable steps (`job.step`) and `job.key`, retention, inspecting and repairing, flow control (`pause` and `resume`, a queue `rateLimit`, `debounce` and `throttle`), groups (fair turns between tenants, priority within each, a per-group `concurrency`), recurring jobs (`schedules`: cron, time zones and DST, `every`, runtime `upsert`), results, waiting with `finished` and `cancel`, timeouts and the handler's `signal`, progress, `idle()` and `close({ grace })`, the worker's events, a spec, and the round trips, and `localQueues` to run them without Redis |
| [Rate limits](guide/guard/rate-limits.md) | you want to hold a caller to so many requests per window — logins per address, exports per user — with the algorithm, choosing `burst`, costs, a deadline per call (`timeoutMs`), and an HTTP recipe for any framework |
| [Quotas](guide/guard/quotas.md) | you want a cap per key per calendar window — AI calls a day per workspace — with `reserve`, `enforce`, `peek`, `release` into the window a unit was reserved in (`period`), `reset`, and a 402 recipe; and how it differs from a rate limit |
| [Idempotency](guide/guard/idempotency.md) | an operation must happen once per client key however often it is retried — an order, a charge — with the fingerprint, the lease and its heartbeat, waiting for a running key with `wait`, a deadline per command (`timeoutMs`), `ttl` and `lease`, changing the schema, the storage, and an HTTP recipe for the `Idempotency-Key` header in any framework |
| [Testing rate limits and idempotency](guide/guard/testing.md) | you are writing `bun test` specs for code that uses a limit or an idempotent operation: a real Redis from `@softistx/redis/testing` (`startTestRedis`, building it ahead with `buildTestRedis` or `$REDIS_BIN`), emptying it between specs, the retry when two suites take the same port (`retryOnBusyPort`, also for a MongoDB), why moving the clock refills nothing, and a Redis that does not answer in time |
| [Upgrading from `@nxgt/redis-guard`](guide/guard/upgrading.md) | you are on `@nxgt/redis-guard` 0.2 or earlier: installing `zod`, shortening `lease`, matching on `code`, and a rolling deploy |
| [Troubleshooting](troubleshooting.md) | a call threw — a `RedisError`, a `GuardError` or a `QueueError` — a connect hung, a cached value came back `undefined`, a limit allows more or less than you expected, or the same request ran twice, and you want the reason |
| [Roadmap](roadmap.md) | you want to know what is coming, and what has been ruled out |

The [README](../README.md) is the short version: install, one example per
area, and the traps in one line each.
