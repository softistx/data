# @softistx/redis

Redis on **Bun's own client** — no third-party driver. One connection shared
per URI, caches and channels described once and typed from their schema, and a
lock that is safe to release — and rate limits and idempotent operations, wired the same way, each one atomic script timed by the Redis server's clock. Append-only streams (a capped log you can replay and follow live) sit beside them. A queue keeps jobs until a worker has finished them: delays, priorities, retries with backoff, at-least-once.

```ts
import { defineRedis, openRedis } from '@softistx/redis';
import * as caches from './caches';           // every `defineCache` of the app
import * as channels from './channels';       // every `defineChannel`
import * as limits from './limits';           // every `defineRateLimit`
import * as idempotency from './idempotency'; // every `defineIdempotency`

export const redis = await openRedis(
	defineRedis({
		uri: process.env.REDIS_URL!,
		prefix: 'myapp:prod',
		caches,
		channels,
		limits,
		idempotency,
	}),
);

const user = await redis.cache.users.remember(id, () => loadUser(id));
await redis.channels.created.publish(user);
await redis.lock('import', () => importEverything());
await redis.limits.login.enforce({ ip });
const order = await redis.idempotency.orders.run({ user, key }, () => placeOrder());
```

`redis.cache.users` is the bound cache `bindCache(client, users)` gives, and
`redis.channels.created`, `redis.limits.login` and `redis.idempotency.orders`
the same for a channel, a rate limit and an idempotent operation — each under
the key its definition is exported by, with the deployment's prefix already in
front of everything it writes. Nothing else has to be passed around: no client,
no `bindCache` or `bindRateLimit` at a call site, no prefix spelled by hand.

`redis.instances.default.client` is Bun's `RedisClient`, untouched: everything
this package does not wrap is still there. The pieces `defineRedis` and
`openRedis` are made of — `connectRedis`, `defineCache` and `bindCache`,
`withLock`, `defineChannel` — are exported too, and are what the sections
below describe.

> **0.x, on Bun's `RedisClient`.** The API is still settling.

## Install

`@softistx/redis` is a public package on npm. It moved from `@nxgt/redis`,
which gets no new version: replace the name in your imports and `package.json`.

```sh
bun add @softistx/redis zod typescript @types/bun
```

- **Bun 1.4 or later, and Bun only.** `RedisClient` is built into Bun, which
  is why there is no client dependency to install — and why this package does
  not run on Node. It uses `duplicate()`, `subscribe`/`unsubscribe` and the
  variadic `set` overload, all of which Bun 1.4 has.
- `zod` `>=4.6.5 <5`: required peer. A cache and a channel are described by a
  schema, and nothing is stored or published unchecked.
- `typescript` `^6.0.3 || ^7.0.0`: required peer, the range every `@nxgt` package
  accepts.
- `@types/bun`: required to typecheck. The shipped declarations name Bun's own
  `RedisClient` and `RedisOptions`, so without Bun's types the first `tsc`
  fails with `Cannot find module 'bun'`.
- Tested against Redis 7.4.
- `redis-memory-server` `>=0.17.1 <0.19`: **optional** peer, for
  `@softistx/redis/testing` alone (see Testing). Install it as a devDependency
  only where a suite imports that subpath; nothing else loads it, so an
  application that never imports `/testing` never installs it.

## The pieces underneath

```ts
import { z } from 'zod';
import { bindCache, connectRedis, defineCache, withLock } from '@softistx/redis';

const userCache = defineCache({
	name: 'user',
	key: (id: string) => id,
	ttl: 300,                                   // seconds
	schema: z.object({ id: z.string(), email: z.string() }),
});

const redis = await connectRedis(process.env.REDIS_URL!);
const users = bindCache(redis.client, userCache);

const user = await users.remember(id, () => loadUser(id));

await withLock(redis.client, 'invoices:nightly', sendInvoices, {
	ttl: 60_000,                                // milliseconds — see Traps
	wait: 5_000,
});
```

`redis.client` is Bun's `RedisClient`, untouched.

## Rate limits and idempotency

Guards, **wired, or bound by hand** (quotas, below, only by hand). Wired, they are `redis.limits.<name>`
and `redis.idempotency.<name>`, bound by `openRedis` under the instance's
prefix (see Wiring); by hand, `bindRateLimit` and `bindIdempotency` take any
Bun `RedisClient` — the `redis.instances.default.client` of a wiring, or one
you opened — and write no prefix. **The two write different keys under a
prefix**, so an application that moves from by hand to wired starts with new
counts and no stored result. Each is described once, keyed by a typed function,
and checked by an atomic script on the server, timed by the **Redis server's
clock**, so every process sharing the Redis agrees. Their error is
`GuardError`, with its own codes (see Errors).

**A rate limit** — so many requests per window, per caller:

```ts
import { bindRateLimit, defineRateLimit, GuardError } from '@softistx/redis';

export const exportLimit = defineRateLimit({
	name: 'export',
	key: (p: { org: string; user: string }) => `${p.org}/${p.user}`,
	limit: 10,          // ten requests…
	per: 60_000,        // …a minute, in MILLISECONDS — see Traps
	burst: 20,          // and up to twenty at once from a full bucket
});

const exports = bindRateLimit(client, exportLimit);   // `client`: a Bun RedisClient

async function startExport(who: { org: string; user: string }): Promise<Response> {
	try {
		await exports.enforce(who);   // consume() answers { allowed, retryAfter, … } instead
	} catch (error) {
		if (error instanceof GuardError && error.code === 'RATE_LIMITED') {
			const seconds = Math.ceil((error.retryAfter ?? 0) / 1000);
			return new Response('Too many exports', {
				status: 429,
				headers: { 'Retry-After': String(seconds) },
			});
		}
		throw error;
	}
	return new Response('Export started', { status: 202 });
}
```

It is **GCRA**, one Lua script over one key, in exact integers; a denial and a
`peek` write nothing, and an idle limit leaves no key. The
[rate limits guide](docs/guide/guard/rate-limits.md) has the algorithm, choosing
`burst`, costs, and the `RateLimit-*` headers.

**A quota** — a cap per calendar window (a day, an hour), with refunds. Unlike a
rate limit, whose bucket refills continuously, the count starts again at 0 when
the window ends. Quotas are bound by hand for now, not wired by `openRedis`:

```ts
import { bindQuota, defineQuota } from '@softistx/redis';

export const aiDaily = defineQuota({
	name: 'ai.cap',          // put the prefix here: no instance prefix is added
	key: (p: { workspaceId: string }) => p.workspaceId,
	cap: 200,
	window: 'utc-day',       // or a length in MILLISECONDS, aligned on the epoch
});

const ai = bindQuota(client, aiDaily);   // `client`: a Bun RedisClient

const held = await ai.reserve({ workspaceId: 'w1' });   // counts 1 if it fits
if (!held.allowed) {
	// 402: held.resetAfter is the milliseconds until the window ends
}
try {
	await callProvider();
} catch (error) {
	await ai.release({ workspaceId: 'w1' }, { period: held.period });   // refund into the same window
	throw error;
}
```

`enforce` throws `QUOTA_EXCEEDED` instead, and `peek(params, 0)` reads the
count. The [quotas guide](docs/guide/guard/quotas.md) has the options, the
results and a Hono route.

**Unique counts** — how many distinct items (users, clients) were seen per day or
hour, on a Redis HyperLogLog: about 12 KB per key whatever the count, 0.81 %
standard error. Bound by hand, like quotas:

```ts
import { bindUniqueCounter, defineUniqueCounter } from '@softistx/redis';

export const dailyUsers = defineUniqueCounter({
	name: 'uniques.users',   // put the prefix here: no instance prefix is added
	key: (p: { day: string }) => p.day,
	ttl: '40d',              // optional; renewed by every add and merge
});

const users = bindUniqueCounter(client, dailyUsers);   // `client`: a Bun RedisClient

await users.add({ day: '2026-01-01' }, 'user-1', 'user-2');   // PFADD
await users.count({ day: '2026-01-01' });                      // PFCOUNT: 2
await users.count({ day: '2026-01-01' }, { day: '2026-01-02' }); // union, stores nothing
await users.merge({ day: 'week-1' }, { day: '2026-01-01' }, { day: '2026-01-02' }); // PFMERGE
```

The [unique counts guide](docs/guide/unique-counts.md) has the options and the
traps.

**Streams** — an append-only log per room, job or document, on a Redis Stream:
`append` under a `MAXLEN` cap, `range` between ids, a blocking `read`, and
`follow` to replay then tail live without gap or duplicate. Entries are checked
against a schema on write and on read. Bound by hand, like quotas:

```ts
import { z } from 'zod';
import { bindStream, defineStream } from '@softistx/redis';

export const roomLog = defineStream({
	name: 'rooms.log',      // put the prefix here: no instance prefix is added
	schema: z.object({ user: z.string(), text: z.string() }),
	key: (p: { room: string }) => p.room,
	maxLen: 10_000,         // every append trims to the newest 10 000
	ttl: '7d',              // optional; renewed by every append
});

const log = bindStream(client, roomLog);   // `client`: a Bun RedisClient

const id = await log.append({ room: 'a' }, { user: 'u1', text: 'hi' });   // XADD
await log.range({ room: 'a' }, { count: 20, reverse: true });             // XREVRANGE
await log.read({ room: 'a' }, { after: id, block: '5s' });                // XREAD BLOCK; [] on timeout
const signal = AbortSignal.timeout(60_000);   // or an AbortController's signal
for await (const entry of log.follow({ room: 'a' }, { after: '0', signal })) {
	console.log(entry.id, entry.data.text);   // replay from the start, then live
}
await log.trim({ room: 'a' }, { maxLen: 100 });                           // XTRIM
await log.expire({ room: 'a' }, '1h');                                    // PEXPIRE
```

The [streams guide](docs/guide/streams.md) has the bounds, the blocking
connections and the traps.

**An idempotent operation** — run once per key, and replay the result to every
repeat:

```ts
import { z } from 'zod';
import { bindIdempotency, defineIdempotency, GuardError } from '@softistx/redis';

export const createOrder = defineIdempotency({
	name: 'orders.create',
	key: (p: { user: string; key: string }) => `${p.user}/${p.key}`,
	ttl: 86_400,        // SECONDS a finished result is replayed
	lease: 30_000,      // MILLISECONDS a crashed run holds the key — see Traps
	schema: z.object({
		orderId: z.string(),
		status: z.string().default('placed'),
	}),
});

const orders = bindIdempotency(client, createOrder);

async function postOrder(request: Request, user: string): Promise<Response> {
	const key = request.headers.get('Idempotency-Key');
	if (!key) return new Response('Idempotency-Key is required', { status: 400 });
	const body = await request.text();
	try {
		const { value, replayed } = await orders.run(
			{ user, key },
			() => placeOrder(JSON.parse(body)),   // returns { orderId }
			{ fingerprint: body, wait: 2_000 },  // the raw body, hashed; ms to wait
		);
		return Response.json(value, {
			status: 201,
			headers: replayed ? { 'Idempotent-Replayed': 'true' } : {},
		});
	} catch (error) {
		if (error instanceof GuardError && error.code === 'IN_PROGRESS') {
			const seconds = Math.ceil((error.retryAfter ?? 0) / 1000);
			return new Response('Still running', {
				status: 409,
				headers: { 'Retry-After': String(seconds) },
			});
		}
		if (error instanceof GuardError && error.code === 'MISMATCH') {
			return new Response('This key was used for another request', { status: 422 });
		}
		throw error;
	}
}
```

A repeat within `ttl` gets the stored result, `replayed: true`, without
calling `work`; one during the first run waits up to `wait` ms for it, and
gets `IN_PROGRESS` if it is still running. **A thrown error is never stored**,
so a failure the client must get back on every repeat is returned as a union
member of the schema — see
[a failure worth replaying](docs/guide/guard/idempotency.md#a-failure-worth-replaying-is-a-result).
The [idempotency guide](docs/guide/guard/idempotency.md) has the fingerprint,
the lease and its renewals, `wait`, the storage, and the HTTP recipe in full;
[testing](docs/guide/guard/testing.md) shows specs for both.

**A deadline per call.** `consume`, `enforce` and `peek` take
`{ timeoutMs }` after the cost, and `run` takes it beside `fingerprint` and
`wait`. A Redis that has not answered by then rejects the call with
`GuardError` `TIMEOUT`, naming the definition, never the key — so a slow
Redis can fail a request fast, open or closed as you decide:

```ts
try {
	await redis.limits.login.enforce({ ip }, 1, { timeoutMs: 200 });
} catch (error) {
	if (!(error instanceof GuardError)) throw error;
	if (error.code === 'TIMEOUT') console.warn(error.message); // fail open: let the login through
	else return tooManyRequests(error.retryAfter);
}
```

**A timed-out script may still run**: the command was sent, and Redis runs it
whenever it gets to it. A `consume` or `enforce` that timed out may still have
**counted its cost**; a `run` whose result could not be stored in time may
still store it — see Traps.

| Function | |
| --- | --- |
| `defineRateLimit({ name, key, limit, per, burst? })` | describes a rate limit; talks to nothing. Frozen. A definition that could never work is a bare `TypeError`, normally at import |
| `consumeRateLimit(client, { key, limit, per, burst?, cost?, timeoutMs?, name? })` | counts one call against a policy given **per call** (no definition, the key spelled whole), same script and same `LimitResult` as `consume`; see the guide's "A policy given per call" |
| `bindRateLimit(client, definition)` | binds it to a `RedisClient`: `definition` (read-only: `limit`, `per`; bound by hand it is the given definition, wired it is a frozen copy with the prefixed name), `keyFor`, `consume(params, cost = 1, { timeoutMs?, name? })`, `enforce` (throws `RATE_LIMITED`), `peek` (counts nothing; `cost` may be `0`) — all three take the same `{ timeoutMs? }` — and `reset`. Every duration is a delay in milliseconds, rounded up — never a date |
| `defineQuota({ name, key, cap, window })` | describes a quota: `cap` units per `window`, `'utc-day'` or a length in **milliseconds** aligned on the epoch. Talks to nothing. Frozen. A definition that could never work is a bare `TypeError` |
| `bindQuota(client, definition)` | binds it to a `RedisClient`, with no instance prefix: `definition`, `keyFor`, `reserve(params, cost = 1, { timeoutMs?, name? })` (atomic; a refusal counts nothing), `enforce` (throws `QUOTA_EXCEEDED`), `peek` (`cost` may be `0`), `release(params, { cost?, period?, timeoutMs? })` (refunds into the window `period` names; never below 0) and `reset`. Results carry `allowed`, `cap`, `used`, `remaining`, `resetAfter` (a delay in milliseconds) and `period` |
| `defineUniqueCounter({ name, key, ttl? })` | describes a HyperLogLog counter: keys are `<name>:<key(params)>`, `ttl` optional. Talks to nothing. Frozen |
| `bindUniqueCounter(client, definition)` | binds it to a `RedisClient`, with no instance prefix: `definition`, `keyFor`, `add(params, ...items)` (PFADD; `true` when the estimate changed), `count(...params)` (PFCOUNT, the union over several), `merge(destination, ...sources)` (PFMERGE; gives the new estimate) and `delete(params)` |
| `defineStream({ name, schema, key, maxLen?, approximate?, ttl? })` | describes a Redis Stream log: keys are `<name>:<key(params)>`, entries checked against `schema`, `maxLen` applied on every append. Talks to nothing. Frozen |
| `bindStream(client, definition)` | binds it to a `RedisClient`, with no instance prefix: `definition`, `keyFor`, `append(params, entry)` (XADD under `maxLen`, resolves with the id; `RedisError` `INVALID` for a refused entry), `range(params, { from, to, count, reverse })`, `read(params, { after, count, block })` (XREAD; `[]` on a `block` timeout), `follow(params, { after, count, signal })` (async iterator), `trim(params, { maxLen \| minId })`, `expire(params, ttl)`, `length(params)`, `delete(params)` |
| `defineIdempotency({ name, key, ttl, lease?, schema })` | describes an idempotent operation; talks to nothing. Frozen. `ttl` in **seconds**, `lease` in **milliseconds** (default `10_000`) |
| `bindIdempotency(client, definition)` | binds it to a `RedisClient`: `definition` (read-only: `ttl`, `lease`), `keyFor`, `run(params, work, { fingerprint?, wait?, timeoutMs?, name? })` resolving to `{ value, replayed }`, and `forget(params)` |

Wired, the same two are `redis.limits.<name>` and `redis.idempotency.<name>`
(above); the functions here are the by-hand way.

A bound guard exposes the definition it was bound with, read-only, so code that
receives it need not be handed the policy a second time. Wired, it is the copy
with the prefix, frozen: `definition.name` is the name actually written.

```ts
redis.limits.api.definition.limit; // 100
redis.limits.api.definition.per;   // 60_000
redis.cache.users.definition.ttl;  // 60 (seconds)
redis.idempotency.orders.definition.ttl;   // 86_400 (seconds)
redis.idempotency.orders.definition.lease; // 30_000 (milliseconds)
```

The types are `RateLimitDefinition`, `BoundRateLimit`, `LimitResult`,
`CallLimit`, `LimitCallOptions`, `IdempotencyDefinition`, `BoundIdempotency`, `Idempotent`
and `RunOptions`; `@softistx/redis/testing` exports `TestRedis`, `TestRedisOptions`
and `BusyPortOptions`.

## Testing

`@softistx/redis/testing` starts a real Redis for a suite — the version this
package is tested against, on a free port, with no Docker:

```sh
# the subpath's optional peer; the variable skips its postinstall build
REDISMS_DISABLE_POSTINSTALL=1 bun add -d redis-memory-server
```

```ts
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import { bindRateLimit } from '@softistx/redis';
import { startTestRedis, type TestRedis } from '@softistx/redis/testing';
import { loginLimit } from '../src/limits';

let server: TestRedis;
let client: RedisClient;

beforeAll(async () => {
	server = await startTestRedis();   // builds Redis on a cold cache — see below
	client = new RedisClient(server.uri);
}, 180_000);

beforeEach(() => server.reset());     // FLUSHALL: each test starts from nothing

afterAll(async () => {
	client.close();
	await server.stop();
});

test('five logins a minute', async () => {
	const login = bindRateLimit(client, loginLimit);
	for (let i = 0; i < 5; i += 1) await login.enforce({ ip: '203.0.113.7' });
	expect((await login.consume({ ip: '203.0.113.7' })).allowed).toBe(false);
});
```

- **Redis is compiled from source the first time** — neither redis/redis nor
  valkey publishes a binary — which takes about two minutes, then 23 ms a
  start. Build it before the suite rather than inside a hook's timeout, with
  a script your `test` runs first:

  ```ts
  // test/redis.ts — "test": "bun run test/redis.ts && bun test"
  import { buildTestRedis } from '@softistx/redis/testing';
  console.log(await buildTestRedis());
  ```

  Or set **`$REDIS_BIN`** to a `redis-server` you already have, and nothing
  is built.
- `startTestRedis(options?: TestRedisOptions)` — `{ binary?, version?, downloadDir? }` — and
  `buildTestRedis` take the same options: `binary` wins over `$REDIS_BIN`;
  `version` defaults to `TEST_REDIS_VERSION` (7.4.1); `downloadDir`, where
  the build is cached, defaults to `node_modules/.cache/redis-memory-server`
  — cache it in CI. It resolves to `{ uri, reset, stop }`. A start that fails
  because another process took the chosen port (`Port N already in use`) is
  tried again with a new one; `retryOnBusyPort(start, { attempts?, delayMs? })`
  is the same retry for any other in-memory server, a MongoDB for example (see
  [Testing rate limits and idempotency](docs/guide/guard/testing.md)).
- `redis-memory-server`'s own postinstall builds the *latest* Redis on
  `bun add`, a binary `startTestRedis` does not use: set
  `REDISMS_DISABLE_POSTINSTALL=1` for the install to skip it.

The [testing guide](docs/guide/guard/testing.md) has whole specs for a rate
limit and an idempotent operation.

## Queue

Jobs that must run, but not inside the request that asked for them — kept
until a worker has finished each one, retried with backoff when it throws.

```ts
import { bindQueue, defineQueue, defineRedis, JobError, openRedis } from '@softistx/redis';
import { z } from 'zod';

// queues.ts, exported with `export const mails = …`
const mails = defineQueue({
	name: 'mails',
	schema: z.object({ to: z.string() }),
	attempts: 5,                     // runs before the job fails for good
	backoff: { base: '2s' },         // doubles, with jitter
});

// the `queues` key takes the module: `import * as queues from './queues'`
const redis = await openRedis(
	defineRedis({
		uri: process.env.REDIS_URL!,
		prefix: 'myapp:prod',
		queues: { mails },
	}),
);
const queue = redis.queues.mails;

await queue.add({ to: 'ada@example.com' }, { id: 'welcome:ada', delay: '10m' });

const worker = queue.work(
	async ({ id, data }) => {
		await sendMail(data.to, { idempotencyKey: id }); // may run again: be idempotent
	},
	{ concurrency: 4 },
);
worker.on('error', (error) => console.error(error));

await redis.close({ grace: '10s' }); // on shutdown: workers get up to 10 s, then the rest is aborted
```

A job can run more than once, so put each side effect in a durable step: its
value is committed once and a later attempt gets it back, never overwritten by
a stale attempt. The fence is checked at the step's edges, not while `fn` runs,
so `fn` may run more than once (a crash, or a lease lapsing mid-`fn`): pass
`job.key(name)` downstream, a key that is the same on every attempt, for the
other side to deduplicate on.

```ts
queue.work(async (job) => {
	await job.step('send', () => sendMail(job.data.to, { idempotencyKey: job.key('send') }));
});
```

Every `add` returns a handle that waits for the outcome; give the queue a
`result` schema and `finished()` resolves with the handler's typed return
(without one, it resolves `undefined`; `finished({ timeout })` is a hard bound, rejecting `WAIT_TIMEOUT` on time even if the connection hangs). `timeout` bounds a run, and the
handler's `signal` aborts when it is canceled, times out or the worker closes:

```ts
const resizes = defineQueue({
	name: 'resizes',
	schema: z.object({ imageId: z.string() }),
	result: z.object({ url: z.string() }),
	timeout: '5m',
});
const resizing = bindQueue(redis.instances.default.client, resizes); // by hand: no prefix
resizing.work(async ({ data, signal }) => ({ url: await resize(data.imageId, { signal }) }));

const handle = await resizing.add({ imageId: 'img-1' });
const { url } = await handle.finished({ timeout: '30s' }); // or QueueError FAILED, CANCELED, WAIT_TIMEOUT…
```

`add` and `addMany` wait 10 seconds for Redis, then reject with
`ENQUEUE_TIMEOUT`: the script was sent, so the job may still be added. Set
`enqueueTimeoutMs` on `bindQueue`, on a `defineRedis` instance or on the call.

A job runs **at least once**: after a crash it runs again, so the handler must
be safe to repeat. Throw `new JobError(message, { retry: false })` to give up,
or `{ retryIn: '5m' }` to choose the wait. `redis.queues.mails` is the queue
under the deployment's prefix; after `redis.close()`, `add`, `addMany`,
`finished` and `work` throw `QueueError` `CLOSED`. A queue can also be bound by
hand with `bindQueue(client, definition)`, with no prefix and no `CLOSED`. The
[queue guide](docs/guide/queues.md) has results, timeouts, progress, events, priorities, flow control, retention, inspection and a spec.
A complete example, with a producer, a worker, groups per tenant and a nightly schedule, is `examples/queue-mails` in the [repository](https://github.com/softistx/data/tree/develop/examples/queue-mails); the guide's [benchmark](docs/guide/queues.md#benchmark) gives throughput and latency, measured locally.

## What it does not do

- **No `multi`/`exec`.** Bun's client has none, and nothing here needs one:
  the lock is `SET NX PX`, one command, and its release is one script.
- **It does not retry a command for you.** Bun's client reconnects a connection
  that was once made, and a command that fails fails, with Redis's own error.
  The first connection is another matter: see
  [Starting while Redis is down](#starting-while-redis-is-down).
- **Pub/sub is not a queue.** It is fire-and-forget — see Traps; for a message that must not be lost, use the [queue](#queue).
- **It listens to no signal.** Closing on shutdown is yours, with `close()` or
  `closeRedis()`.

## API

### Wiring

```ts
// src/redis/caches.ts
import { defineCache } from '@softistx/redis';
import { z } from 'zod';

export const users = defineCache({
	name: 'user',
	key: (id: string) => id,
	ttl: 300,                              // seconds
	schema: z.object({ id: z.string(), email: z.string() }),
});
```

```ts
// src/redis/limits.ts and src/redis/idempotency.ts
export const login = defineRateLimit({
	name: 'login',
	key: (p: { ip: string }) => p.ip,
	limit: 5,
	per: 60_000,                           // milliseconds
});
export const orders = defineIdempotency({
	name: 'orders.create',
	key: (p: { user: string; key: string }) => `${p.user}/${p.key}`,
	ttl: 86_400,                           // seconds
	schema: z.object({ orderId: z.string() }),
});

// elsewhere: defineRedis({ uri, prefix: 'myapp:prod', caches, limits, idempotency })
await redis.limits.login.enforce({ ip });         // key: myapp:prod:login:<ip>
await redis.idempotency.orders.run({ user, key }, () => placeOrder());
```

Every export that is a `defineCache` becomes a key on `redis.cache`, every
`defineChannel` a key on `redis.channels`, every `defineRateLimit` one on
`redis.limits` and every `defineIdempotency` one on `redis.idempotency`, under
the name it is **exported** by; a schema, a type or a constant in the same file
is left where it is. One definition exported under two keys is refused: both
would write the same keys. A name shared by a cache, a rate limit and an
idempotency on one instance is refused too — all three write `<name>:<key>` —
at wiring time only, comparing names (a rename is the fix); channels are exempt.
Each slot keeps only its own kind, so one module may be passed to several.
These are scopes, not
one client with names on it: nothing falls through to the driver, and a key
wired nowhere is plainly `undefined`. A guard written by hand keeps no prefix:
**wired, its keys are `myapp:prod:login:<ip>`, so moving an application from
`bindRateLimit` to the wiring restarts its counts and its stored
results** — see [the guards' wiring page](docs/guide/wiring/guards.md).

| Key of `defineRedis` | Default | |
| --- | --- | --- |
| `uri` | — | Where to connect. One of `uri` and `client`, never both |
| `client` | — | A client the application opened. **Never closed** by `openRedis` |
| `clientOptions` | `{}` | Bun's `RedisOptions`, passed with `uri`. Refused beside `client` |
| `prefix` | — | Put in front of every key, channel, lock, rate-limit key and idempotency key this instance writes |
| `caches`, `channels`, `limits`, `idempotency`, `queues`, `presence` | — | `import * as caches from './caches'`, as it is |
| `instances` | — | Several Redis instances, each taking the keys above. Written *instead* of them |

`defineRedis` **connects to nothing and reads no environment variable**; what
is wrong with the wiring throws there, where the application starts. A single
instance is named `default`; with several, `redis.cache` and `redis.channels`
are `never` (as are `redis.limits`, `redis.idempotency` and `redis.queues`) and `redis.instances.<name>` says which, as does `{ on: 'cache' }`
on `redis.lock`.

```ts
await redis.lock('import', work, { on: 'cache' });   // lock:myapp:import
const health = await redis.ping();                    // { default: { ok: true, latencyMs } }
await redis.close();                                  // or `await using redis = await openRedis(…)`
```

`close()` closes every subscription the wiring started and then the clients it
opened, in that order; a `client` the configuration handed in is left alone.
`RedisOf<typeof config>` writes the type of the result from the configuration.
The scopes are exported for code that names them: `InstanceScope`, `CacheScope`,
`ChannelScope`, `LimitScope`, `IdempotencyScope` and `QueueScope`, with their
top-level forms `SoleInstance`, `SoleCache`, `SoleChannels`, `SoleLimits`,
`SoleIdempotency` and `SoleQueues`, and `BoundChannel`, `PayloadOf`, `Redis` and
`RedisLockOptions`.
The wiring raises a bare `TypeError` naming the instance and what to do — all
at wiring time — and what a call throws is the `RedisError` of the next
sections. Every message is in
[docs/troubleshooting.md](docs/troubleshooting.md#wiring-defineredis-and-openredis).

Each of these is a `@ts-expect-error` case in the type tests: `redis.cache.nope`;
a cache read or written with the wrong params or a field its schema does not
have; a payload a channel's schema does not describe; `redis.cache` on several
instances, and `{ on: 'nowhere' }` on `lock`; a cache read off an instance that
wires only channels; a limit or an idempotency that is not wired, including a cache
read from `redis.limits`; an option the configuration does not have.

### Starting while Redis is down

Hand `openRedis` an unconnected client and it connects in the background,
retrying with a growing pause (200 ms doubling to 5 s) until Redis answers. The
application starts at once; a call fails at once (`enableOfflineQueue: false`)
until Redis is up, then works, and the queue workers and rate limits recover
with no restart. The same holds for a connection that drops later: Redis
restarted, a network blip, an outage longer than Bun's `maxRetries`. Bun alone
does not recover: once its `maxRetries` (about 30 to 40 s with the defaults)
are spent, the client stays closed, and every command throws until the process
restarts (measured on Bun 1.4.4, with `maxRetries` spent: seen after a host
reboot, where every container starts at once).

```ts
import { defineRedis, openRedis } from '@softistx/redis';
import { RedisClient } from 'bun';
import * as limits from './limits';
import * as queues from './queues';

const client = new RedisClient(process.env.REDIS_URL!, {
	enableOfflineQueue: false,
	connectionTimeout: 1_000,
});
export const redis = await openRedis(
	defineRedis({
		client,
		limits,
		queues,
		background: {
			onDown: (error) => console.warn('redis unavailable', error), // once
			onUp: () => console.info('redis is back'),                   // once
		},
	}),
);
// on shutdown: stops the retries, the queues and the wiring; closing the client is yours
await redis.close();
client.close();
```

No `client.connect()` call is needed, and one that stays is harmless. `onDown`
fires once per outage (at the first failed attempt, or when Bun gives up on a
connection that dropped), and `onUp` once, when Redis answers after it
(neither if Redis was up at once, nor for a drop Bun's own retries cured). `background.backoff` is
`{ initialMs, maxMs }`. A client that is already connected is not reconnected by
`openRedis`, and `background` is refused beside a `uri`, which waits for Redis. Without
`openRedis`, `connectInBackground(client, options)` does the same and returns
`{ connected, stop() }`; `backoff` values must be whole milliseconds, at least 1. Bun's own reconnect gives up after `maxRetries` (about 30 to 40 s
with the defaults); the package's retry takes over from there, at start-up and
after a drop alike, with the same backoff, so a Redis that comes up minutes late
is still reached with no `maxRetries: 1_000_000` on the client. It hooks the
client's `onclose` (a handler you set before stays called, and `client.close()`
or `stop()` ends the retries; `connectInBackground` wraps `client.close`); do not
replace `onclose` afterwards, or the retries after a drop silently stop.

### Connection

```ts
const redis = await connectRedis(url, { autoReconnect: false });
const health = await redis.ping();          // never throws
await redis.close();                        // or `await using redis = …`
```

`connectRedis(uri, options?)` shares one `RedisClient` per URI, connected once
even when the calls race. `options` is **Bun's own `RedisOptions`** —
`autoReconnect`, `connectionTimeout`, `maxRetries` and the rest — kept as a
copy, so your object is yours to change afterwards. A connect that fails is
forgotten, so calling again retries it.

| `RedisConnection` | |
| --- | --- |
| `client: RedisClient` | Bun's own, shared |
| `ping(options?)` | `{ ok: true, latencyMs }` or `{ ok: false, error }`, within `timeoutMs` (default 2 s). Never throws |
| `close()` | idempotent. The client closes with the last holder |

`closeRedis()` closes every client, whoever still holds one — the end of a
process, or of a test file.

| Type | |
| --- | --- |
| `RedisConnection` | what `connectRedis` gives back; also `AsyncDisposable` |
| `BackgroundConnectOptions`, `BackgroundConnection` | the options of `connectInBackground` and of an instance's `background`, and what it returns |
| `PingResult` | `{ ok: true, latencyMs: number } \| { ok: false, error: unknown }` |

### Cache

```ts
const seatCache = defineCache({
	name: 'seat',
	key: (p: { org: string; user: string }) => `${p.org}/${p.user}`,
	ttl: 60,                                   // seconds
	schema: z.object({ taken: z.number() }),
});

const seats = bindCache(redis.client, seatCache);
await seats.set({ org: 'acme', user: 'u1' }, { taken: 3 });
```

`defineCache({ name, key, ttl, schema })` describes a cache; it talks to
nothing. The key is a **function**, so nothing is spelled by hand at a call
site and a renamed parameter is a compile error. A stored key is
`` `<name>:<key(params)>` ``. `ttl` is **seconds**, Redis's own unit for `EX`.

| `BoundCache<P, T, I>` | |
| --- | --- |
| `definition` | the `CacheDefinition` it was bound with, read-only — `definition.ttl`; wired, its `name` carries the prefix |
| `keyFor(params)` | the key it would use, for a caller that needs the string |
| `get(params)` | the value, or `undefined` — a miss, an expiry, or a stale shape |
| `set(params, value, { ttl })` | the value as the schema **accepts** it — a `.default()` field may be left out — checked, then stored as the schema gives it back |
| `remember(params, load, { ttl })` | the value if it is there, otherwise what `load` gives (as the schema accepts it), stored — and given back **as it was stored**, defaults filled |
| `delete(params)` | `true` when something was there |

| Type | |
| --- | --- |
| `CacheDefinition<P, S>` | what `defineCache` takes and gives back |
| `BoundCache<P, T, I>` | what `bindCache` gives back: `T` read, `I` written (`I` defaults to `T`) |
| `ParamsOf<D>` | the params a definition's `key` takes, for a caller writing its own helper |
| `ValueOf<D>` | what a definition's schema gives back — what a read returns |
| `InputOf<D>` | what a definition's schema accepts — what `set` and a loader take |

### Raw string cache

A cache of plain strings, for a generic key/value store: no schema, no JSON,
a lifetime per entry in **milliseconds**, or none.

```ts
import { bindRawCache, defineRawCache } from '@softistx/redis';

const pages = bindRawCache(redis.client, defineRawCache({ name: 'page' }));

await pages.set('home', '<html>…</html>', { ttlMs: 1_500 }); // PX
await pages.set('config', 'v1');                              // never expires
await pages.get('home');                                      // string | undefined
await pages.delete('home');                                   // true when something was there
```

Keys are `<name>:<key>`. A `ttlMs` that is not a whole number above zero throws
a `RedisError` with `code: 'INVALID'`; leave it out for no expiry (a plain
`set` also clears an earlier expiry). Values are stored untouched, so a plain
string another writer left under the key reads as itself.

A raw cache bound by hand has no wiring prefix and is not reachable as
`redis.*`; put the prefix in its `name`.

| Type | |
| --- | --- |
| `RawCacheDefinition` | what `defineRawCache` takes and gives back: `{ name }` |
| `BoundRawCache` | what `bindRawCache` gives back: `definition`, `keyFor(key)`, `get`, `set`, `delete` |

### Locks

```ts
try {
	await withLock(redis.client, 'invoices:nightly', sendInvoices, {
		ttl: 60_000,       // milliseconds the lock is held
		wait: 5_000,       // milliseconds to keep trying to take it
	});
} catch (error) {
	if (error instanceof RedisError && error.code === 'LOCK_HELD') {
		return;            // another worker has it; nothing ran, so move on
	}
	if (error instanceof RedisError && error.code === 'LOCK_LOST') {
		alert('nightly invoices overran their lock');   // it may have doubled
		return;
	}
	throw error;           // the work's own failure
}
```

`withLock(client, key, work, options?)` takes `` `lock:<key>` `` with
`SET NX PX`, runs `work`, and releases it with a script that **checks the
token first** — so a run that overran its `ttl` can never free the lock
somebody else has since taken.

| `LockOptions` | |
| --- | --- |
| `ttl` | milliseconds the lock is held before Redis drops it (default `30_000`) |
| `wait` | milliseconds to keep trying to take it (default `0` — refuse at once) |
| `retryDelay` | milliseconds between tries (default `50`) |

### Pub/sub

```ts
const userCreated = defineChannel({ name: 'user.created', schema: userSchema });

await publish(redis.client, userCreated, user);

await using running = await subscribe(
	redis.client,
	userCreated,
	(user) => console.log('welcome', user.email),   // typed by the schema
	{ onError: (error, raw) => log.warn({ raw }, error) },
);
```

| | |
| --- | --- |
| `publish(client, channel, payload)` | checks the payload, then publishes. Gives the number of subscribers Redis handed it to (two subscriptions to one channel on one client share one connection, so they count once) |
| `subscribe(client, channel, handler, options?)` | listens, each message parsed by the schema. Gives a `Subscription` |
| `SubscribeOptions.onError` | `(error: unknown, raw: string) => void`, called **instead of** the handler for a message that does not parse or a handler that throws. Defaults to `console.error` |
| `SubscribeOptions.onConnectionError`, `SubscribeOptions.signal` | `(error: unknown) => void` for the shared connection's errors (default `console.error`); an `AbortSignal` that bounds the wait for SUBSCRIBE and closes the subscription |
| `Subscription` | `{ channel, close() }`, also `AsyncDisposable`. `close()` is idempotent |
| `publishRaw(client, name, raw)` | publishes a string as it is on a channel named at runtime: no schema, no JSON. Gives the number of subscribers |
| `createRawSubscriber(client, { onError? })` | one shared, reconnecting subscriber connection for runtime channel names, raw strings. `subscribe(name, handler, { signal? })`, `ready()`, `close()`; `AsyncDisposable`. `onError(error, { channel?, raw? })` (below) |

`subscribe` **duplicates** the client, because a subscriber connection can run
most other commands no longer — Redis's own rule. Every `subscribe` on a
client, and every `redis.channels.<key>.subscribe`, shares one reconnecting
connection (the one `createRawSubscriber` keeps): it subscribes again after a
Redis restart, a message published while it is down is lost, and the last
`close()` closes it. The client passed in is untouched and is still the one to
`publish` with. Two subscriptions to one channel on one client share one connection, so they count once in `publish`'s result. Connection errors go to `onConnectionError` (default `console.error`).

Dynamic raw channels, for a name known only at runtime (`room:42`) and a codec
of your own: one duplicate of the client carries every SUBSCRIBE, counted per
name, and subscribes again after a reconnect, an outage included
([guide](docs/guide/channels.md#dynamic-raw-channels)). A handler may be async;
its rejection goes to `onError`.

```ts
const subscriber = createRawSubscriber(redis.client, {
	onError: (error, { channel }) => log.warn({ channel }, error),
});
const room = subscriber.subscribe(`room:${id}`, (raw) => send(raw)); // raw string
await subscriber.ready(); // every SUBSCRIBE acknowledged
await publishRaw(redis.client, `room:${id}`, 'hello');
await room.close(); // the last close of a name sends UNSUBSCRIBE
await subscriber.close();
```

**Keyed streams.** A channel defined with a `key(message)` selector gives
`redis.channels.<name>.stream(key, { bufferSize? })`, an `AsyncGenerator` of the
messages with that key, usable as a GraphQL subscription's `subscribe` result.
One Redis subscription per process, opened by the first read and closed with
the last iterator; `return()` frees an idle iterator at once; a slow reader
loses its oldest messages (`bufferSize`, default 256, a whole number of at
least 1). `await stream.ready()` starts the subscription and resolves once Redis
confirmed it (rejects with the subscribe error), so a `publish` after it is
heard; a first `next()` alone does not wait. `channel.close()` ends every stream; `stream()` on a channel defined
without a `key` throws a `TypeError`. With `fallback: 'local'` on the
definition, a `publish` that fails on the transport reaches this process's
iterators instead of throwing (see Traps).

```ts
const roomChanged = defineChannel({
	name: 'room.changed',
	schema: z.object({ roomId: z.string(), text: z.string() }),
	key: (change) => change.roomId,
});

for await (const change of redis.channels.roomChanged.stream('r1')) {
	console.log(change.text);
}
```

**Local channels, no Redis.** `localChannels({ channels })` binds the same
definitions to a transport inside the process: no client, no connection, no
retry. For a development run, a spec or a single-process app without
`REDIS_URL`. It gives `{ channels, close() }`; each `channels.<name>` has the
`publish`, `subscribe`, `stream(key)` and `close()` of the wiring's channels,
and a message is checked against the schema when it is published and again
when it is delivered, as with Redis. `publish` resolves with the number of
subscriptions it reached. Only this process hears a message, and nothing is
kept. Entries that are not channel definitions are ignored.

```ts
import { localChannels } from '@softistx/redis';
import * as channels from './channels';

const local = localChannels({ channels });
const hears = local.channels.roomChanged.stream('r1');
await local.channels.roomChanged.publish({ roomId: 'r1', text: 'hi' });
await local.close();
```

The queues have the same local form: `localQueues({ queues })` runs the
`defineQueue` definitions, their workers and their `schedules` in the process
(see [Queues](#queues)).

```ts
import { localQueues } from '@softistx/redis';
import * as queues from './queues'; // the module `defineRedis({ queues })` takes

const local = localQueues({ queues });
local.queues.mails.work(async ({ data }) => sendMail(data.to)); // your code
await local.queues.mails.add({ to: 'ada@example.com' });
await local.close(); // stops the workers and the schedules
```

### Presence

`definePresence` describes who is at a key: each member has its own ttl and a
piece of data. Wire it with `defineRedis({ presence })`.

```ts
export const viewers = definePresence({
	name: 'viewers',
	key: (p: { contentId: string }) => p.contentId,
	ttl: '30s',
	schema: z.object({ name: z.string() }),
});

const { changed } = await redis.presence.viewers.join({ contentId }, userId, { name: 'Ada' });
await redis.presence.viewers.refresh({ contentId }, userId);   // heartbeat; false once lapsed
await redis.presence.viewers.list({ contentId });              // [{ member, data, expiresAt }]
await redis.presence.viewers.leave({ contentId }, userId);     // { changed }
```

| | |
| --- | --- |
| `join(params, member, data, { ttl? })` | adds the member or replaces its data, and restarts its ttl. `changed` is `true` when it was new or its data differs |
| `refresh(params, member)` | restarts the ttl; `false` when the member is not there (join again) |
| `leave(params, member)` | removes it; `changed` is `true` when it was there |
| `list(params)` | the live members, oldest expiry first; the lapsed ones are removed in the same call |

`ttl` is a `Duration` (`'30s'`, or milliseconds). Each operation is one Lua
script on a sorted set (score = expiry) and a hash of data, both under the hash
tag `{<prefix>:<name>:<key>}`, timed by the server's clock. `localPresence({ presence })`
gives the same surface in-process: `{ presence, close() }`.

### Queues

| | |
| --- | --- |
| `defineQueue({ name, schema, result?, attempts?, backoff?, lease?, keepCompleted?, keepFailed?, timeout?, rateLimit?, groups?, schedules? })` | describes a queue; talks to nothing. Frozen, every `Duration` resolved to milliseconds. Refuses a definition that could never work with a `TypeError` |
| `bindQueue(client, definition)` | binds it to a `RedisClient`: `definition` (read-only), `add(data, { id?, priority?, timeout?, group?, delay? \| at? })` (or `debounce` or `throttle` in place of `id`) (a `JobHandle`: `id`, `deduplicated`, `finished({ timeout? })`, `cancel()`), `addMany(items)` (each item takes the same options, `group` checked the same way), `work(handler, { concurrency? })` (the handler's `job` has `id`, `data`, `attempt`, `attempts`, `signal`, `progress(value)`, `step(name, fn, { schema? })` and `key(name)`; a `Worker`: `close({ grace? })`, `idle()`, `on(event, listener)`), `get(id)` (a `JobView`, with `group` for a job in a named group), `list(state, { offset?, limit? })`, `counts()` (the five states and `paused`), `pause()`, `resume()`, `retry(id, { fresh? })` (`fresh: true` clears the stored steps), `remove(id)`, `cancel(id)` and `schedules`. Bound by hand: no prefix, never `CLOSED` |
| `schedules: { [id]: { cron, timezone? } \| { every } & { data } }` | on `defineQueue`: recurring jobs, a five-field cron (Vixie day rule, names, steps; no macros, seconds, `L`, `W`, `#`) in an IANA zone, or an interval of at least 1 s. Fire only while a worker runs (see [recurring jobs](docs/guide/queues.md#recurring-jobs)) |
| `queue.schedules.upsert(id, schedule)`, `remove(id)`, `list({ offset?, limit? })` | runtime schedules; `upsert` refuses a definition's id. Types `Schedule`, `ScheduleView` (`origin`, `next`) and `QueueSchedules` (see [recurring jobs](docs/guide/queues.md#recurring-jobs)) |
| `rateLimit: { limit, per, burst? }` | on `defineQueue`: at most `limit` jobs start per `per`, shared by every worker and process of the queue; only a job that starts is charged |
| `groups: { concurrency? }`, `add(data, { group })` | on `defineQueue`: fair turns between groups of jobs (a tenant, a customer), round-robin between groups and by priority inside one; `concurrency` caps one group's running jobs across every worker. Every process must share it (`QueueError` `GROUPS_MISMATCH`). `group` on a queue without `groups`, and a malformed group name, are refused at run time (`TypeError`), not by the types; see [groups](docs/guide/queues.md#groups) |
| `queue.pause()`, `queue.resume()` | stop and restart claims for every worker; running jobs finish, lapsed leases are still reclaimed, `resume` wakes a worker at once; both work after `redis.close()` |
| `add(data, { debounce: { key, wait } })`, `add(data, { throttle: { key, window } })` | debounce keeps the last data and runs `wait` after the last add; throttle keeps the first job and answers its id for `window`. `deduplicated` on the handle; see [flow control](docs/guide/queues.md#flow-control) |
| `localQueues({ queues })` | binds the same `defineQueue` definitions to an in-process scheduler, with no Redis: `{ queues, close() }`, each `queues.<name>` having the `BoundQueue` surface above (`add` with `id`, `delay`, `at`, `priority`, `debounce`, `throttle`; `work`; `finished`; `cancel`; `retry`; `pause`; static and runtime `schedules`). Jobs live in memory and only this process works them; a `rateLimit` is not applied. See [local queues](docs/guide/queues.md#local-queues-without-redis) |
| `defineRedis({ queues })` | wires every queue of the module as `redis.queues.<key>`, under the deployment's prefix (keys `queue:{<prefix>:<name>}:…`, `job.key(name)` as `<prefix>:<queue>:<id>:<name>`), built on first read |
| `redis.close({ grace? })` | closes the queues' workers with `grace` (default 30 s), then refuses `add`, `addMany`, `finished` and `work` with `CLOSED` and rejects pending `finished`; admin calls still pass. Memoised: a second call's `grace` is ignored; a malformed one rejects before anything closes |

The types are `LocalQueues`, `QueueDefinition`, `QueueInput`, `BoundQueue`, `Worker`, `WorkerEvents`, `WorkOptions`, `JobContext`, `StepOptions`, `Handler`, `JobHandle`, `AddOptions`, `RetryOptions`, `JobView`, `JobState`, `QueueCounts`, `QueueRateLimit`, `QueueRate`, `QueueGroups`, `QueueGroupsInput`, `DebounceOptions`, `ThrottleOptions`, `ResultOf`, `ResultInputOf` and `Duration`; `JobError` is what a handler throws to choose its retry.
Wired, `QueueScope` is `redis.queues`, `SoleQueues` its top-level form, and `QueuesOf` and `QueuesIn` read the queues off a configuration.
See the [queue guide](docs/guide/queues.md) and its [durable steps](docs/guide/queues.md#running-twice).

## Errors

`RedisError` is what this package throws once it is talking to Redis, with a
`code` and the `key` or channel it happened on — never a value, and never a
URI.

```ts
if (error instanceof RedisError && error.code === 'LOCK_HELD') { … }
```

| `RedisErrorCode` | |
| --- | --- |
| `LOCK_HELD` | `wait` ran out and somebody else still holds it |
| `LOCK_LOST` | the work finished, but the lock had already expired |
| `INVALID` | a value does not match the schema it is stored or published under; also a raw cache's `ttlMs` that is not a whole number above zero |
| `CONNECTION` | `closeRedis()` closed every client while this `connectRedis` was still connecting |
| `CLOSED` | `subscribe()` on a `createRawSubscriber` that was closed |
| `URI_CONFLICT` | `connectRedis` for a URI already connected with other options |
| `PING_TIMEOUT` | `ping` gave up waiting. **Returned** on `{ ok: false, error }`, never thrown |

`key` is `''` for `CONNECTION`, `CLOSED`, `URI_CONFLICT` and `PING_TIMEOUT` — they are about a connection, not a key —
and it is never the URI, which may carry a password.

**Some `TypeError`s come earlier, at definition time**, and normally at
import: `defineCache` refuses an empty `name` and a `ttl` that is not a finite
number above zero, and `defineChannel` and `defineRawCache` refuse an empty
`name`.
`connectRedis` throws a `RedisError` `URI_CONFLICT` when a URI is already connected with other
options. Redis's own failures come back as they are, from Bun's client.

`GuardError` is what the rate limits, quotas and idempotency throw, with a `code` and
the `definition` it happened on — its `name`, never the key it built nor the
params, which came from a request. It is its own class, not a `RedisError`.

| `GuardErrorCode` | |
| --- | --- |
| `RATE_LIMITED` | `enforce` found the limit spent. Carries `retryAfter`, in milliseconds |
| `QUOTA_EXCEEDED` | a quota's `enforce` found the window's cap spent. Carries `retryAfter`, in milliseconds until the window ends |
| `COST` | a cost that is not a whole number from 1 (0 for `peek`) to the burst, or to a quota's cap |
| `IN_PROGRESS` | `run` found the key still running — at once, or when its `wait` ran out. Carries `retryAfter`: milliseconds until that run's lease lapses **unless renewed**, which a live run does |
| `MISMATCH` | `run` found the key first used with a different fingerprint — or with one where this call has none, or the reverse |
| `INVALID` | what `work` returned does not match the schema — not stored, key given back; or what was stored no longer does — kept, and `work` **not** run again; or the record at the key is not one `run` wrote |
| `LEASE_LOST` | the key was taken from the run before it finished — `forget`, or its lease lapsed because no renewal reached Redis for a whole lease — so a repeat may have run `work` too. Its result was not stored |
| `TIMEOUT` | Redis did not answer within the call's `timeoutMs`. The script was sent and may still run: a `consume`, `enforce` or quota `reserve` may still count its cost, a quota `release` may still refund, a `run` may still take its key or store its result |

An `INVALID` message lists zod's issue **codes** only — never zod's messages
nor the paths, which can quote what the value held. `defineRateLimit` and
`defineIdempotency` (and their `bind*`, for a definition written by hand)
refuse a definition that could never work with a `TypeError`, and `run` a
`fingerprint` or a `wait` of the wrong kind; every guard call refuses a
`timeoutMs` that is not a whole number of 1 or more the same way. Every message is in
[troubleshooting](docs/troubleshooting.md#rate-limits-and-idempotency).

`QueueError` is what a queue throws, with a `code`, the `queue` it happened on
and the `job` id when the call was about one — never the payload. It is its own
class, not a `RedisError`.

| `QueueErrorCode` | |
| --- | --- |
| `INVALID` | `add` or `addMany` got a payload its schema refuses (or throws on), or JSON cannot carry (nothing was written); a handler's result fails the result schema (the job fails, no retry); or `finished` read a stored result the result schema now refuses |
| `NOT_FOUND` | `retry` named a job that is not failed, `remove` one that does not exist, `finished` waited on one that is not in the queue, or `schedules.remove` named a schedule that does not exist |
| `ACTIVE` | `remove` named a job a worker is running |
| `CANCELED` | `finished` waited on a job that was canceled; also a handler's `signal.reason` |
| `FAILED` | `finished` waited on a job that failed for good; `lastError` is `{ name, message }` |
| `WAIT_TIMEOUT` | `finished` waited as long as its `timeout` allowed; the job is untouched |
| `TIMEOUT` | a run passed its `timeout`: a handler's `signal.reason` |
| `ENQUEUE_TIMEOUT` | Redis did not answer `add` or `addMany` within `enqueueTimeoutMs`; the script was sent and may still run |
| `LEASE_LOST` | a run lost its lease, or was canceled while the worker missed the event: a handler's `signal.reason` |
| `CLOSED` | `add`, `addMany`, `finished` or `work` on a wiring whose `redis.close()` has run, or a `finished` still pending when it closed; also a handler's `signal.reason` once the worker closed and its grace passed |
| `GROUPS_MISMATCH` | a call on a queue whose stored `groups` mode (`queue:{<name>}:groups:mode`) differs from this process's `groups` or `concurrency`; nothing was written. Every process must share `groups`; to change it, drain the queue and delete the marker |

`defineQueue` (and `bindQueue`, for a definition written by hand) refuses a
definition that could never work with a `TypeError`, and `add`, `work` and
`list` an option out of range the same way. A handler's own error is kept on
the job, not thrown. Every message is in
[troubleshooting](docs/troubleshooting.md#queues).

## What does not compile

Each is a `@ts-expect-error` case in `test/types/redis.ts`.

- A cache read or written with the wrong key parameters, or the wrong value.
- A `key` that gives something other than a string, or a `ttl` that is not a
  number.
- A cache or a channel with no schema, a channel with no name.
- A cache definition passed to `publish`, or a channel definition to
  `bindCache` — they are otherwise structurally alike.
- A cache definition passed to `bindIdempotency`, or an idempotency to
  `bindCache`: both write `<name>:<key>`, as different Redis types, which
  would be `WRONGTYPE`. A rate limit, a cache, a channel and an idempotency
  are each refused by every other (`test/types/idempotency.ts`).
- A published payload the channel's schema does not describe, and a field a
  subscriber's handler reads that is not on it.
- An option `withLock` does not have.
- The guards' own refusals, in `test/types/guard.ts` and `test/types/idempotency.ts`: a call with the wrong params or a `cost` that is a string, a definition without `per`, `limit`, `key`, `ttl` or `schema`, a `work` that returns what the schema does not accept, a `fingerprint` that is a number, a `timeoutMs` that is a string or given in place of the cost, a `GuardErrorCode` it does not have, and a rate limit handed to `bindIdempotency` or the reverse.

## Traps

- **`ENQUEUE_TIMEOUT` does not mean the job was not added.** The script was
  sent; Redis runs it when it can. Retry with the same job `id`, or the retry
  may add a second job — [more](docs/guide/queues.md#when-redis-does-not-answer).
- **A raw subscriber is at most once, and `openRedis` does not close it.**
  `createRawSubscriber` subscribes again after a drop, but a message published
  while its connection is down is lost, and a handler that is slow or async is
  not awaited before the next message. `openRedis(...).close()` closes the
  clients it opened, not a subscriber you made from `redis.client`: close the
  subscriber yourself, before the client. A handler's rejection is reported to
  `onError`; a quick drop that Bun recovers on its own is silent, only a
  connection it gives up on reaches `onError` — [more](docs/guide/channels.md#dynamic-raw-channels).
- **The local fallback of a keyed channel is opt-in and local.** With
  `fallback: 'local'`, a `publish` that fails on the transport hands the parsed
  message to this process's open `stream()` iterators of its key and resolves
  with `0`; without the option, or for a message the schema refuses or a key
  nobody here reads, it throws as before. Other processes do not hear such a
  message, and if Redis applied the publish but the reply was lost, the local
  iterators hear it twice (once through the subscription, once through the
  fallback). If nothing here reads the key, `publish` throws unless the
  definition also says `onNoLocalReader: 'drop'`: it then resolves with `0`
  and the message is forgotten (a schema refusal still throws).
- **A write is typed by what the schema accepts.** `set` and a `remember`
  loader take `z.input`, so a `.default()` field may be left out. Where a
  field's input type is `unknown` — `z.coerce.number()` — the compiler accepts
  any value there, though the key is still required; a whole `z.preprocess`
  schema accepts anything. There the schema refuses a wrong value at run time.
  A value read back (`z.output`) is not always a valid input: where a
  transform changes a type, its output passed to `set`, or returned by a
  loader, does not compile — see
  [troubleshooting](docs/troubleshooting.md#types).
- **`ttl` is seconds for a cache and milliseconds for a lock.** A cache's is
  Redis's `EX`; a lock's is its `PX` (a raw cache's `ttlMs` is milliseconds too), because a lock's deadline is usually
  well under a second's resolution.
- **A lock's `ttl` is a deadline for the work, not a hint.** Whatever is still
  running when it passes is no longer protected, and `withLock` then throws
  `LOCK_LOST` **after** the work returned — the work may have run beside
  another holder's, so its result is not safe to trust. Size the `ttl` above
  the slowest run you accept.
- **`LOCK_HELD` is not a failure of the work.** Nothing ran. A scheduled job
  that catches it and moves on is usually right; one that retries needs
  `wait`.
- **A release that fails replaces the work's result.** If the work succeeds
  but the release round trip throws — a connection blip — that error is what
  you see, and the work's value is lost. The lock then stays until its `ttl`.
- **A stale shape is a miss, not an error.** A stored value that no longer
  matches the schema — an older deploy's — is deleted and read as `undefined`,
  and so is anything that is not this package's JSON. A value being *written*
  that does not match throws `INVALID` instead: that is a bug, not a leftover.
  `remember` writes through `set`, so a loader returning a refused value
  throws **after** the expensive work has already been paid for.
- **`remember` does not hold a lock.** Two callers missing at once both call
  `load`, and the last one's value is what stays. Wrap it in `withLock` where
  loading is expensive or must happen once.
- **Pub/sub is fire-and-forget.** `publish` gives the number of subscribers
  Redis handed the message to — not a delivery guarantee (two subscriptions to
  one channel on one client share one connection, so they count once). A subscriber that is
  not connected at that instant never sees it, and nothing is replayed. Use a
  stream, or the [queue](#queue), where a message must not be lost.
- **A handler's error never reaches your caller.** It goes to `onError`, which
  writes to `console.error` unless you pass one — a listener's throw has
  nowhere else to go, and Bun ends the process on an unhandled rejection. An
  `onError` that throws is caught too, and reported to `console.error`.
- **`connectionTimeout` does not bound a connect to a port nothing listens
  on.** Measured: Bun reconnects by default and rejects after about **31
  seconds**. Pass `autoReconnect: false` where a fast failure matters, such as
  a startup health check:

  ```ts
  await connectRedis(url, { autoReconnect: false });
  ```

- **…but then every other call for that URI must pass it too.** The options
  must match at each call, or `connectRedis` throws
  `RedisError` `URI_CONFLICT` (`this URI is already connected with other options`) — and the
  message withholds the URI, because it may carry a password. A startup check
  with `autoReconnect: false` and an application `connectRedis(url)` is the
  usual way to hit this: give the check its own URI, close it before the
  application connects, or pass the same options everywhere.
- **The prefix is inside `lock:`** — `redis.lock('import')` under
  `prefix: 'myapp'` writes `lock:myapp:import`, not `myapp:lock:import`,
  because `withLock` writes `lock:${key}` itself. A key you read by hand has to
  be spelled that way.
- **A subscription costs a connection.** Close it, or let `redis.close()` do
  it; one that outlives the wiring is a socket nobody gives back.
- **A client the configuration handed in is never closed**, `await using`
  included. Close it where it was opened.
- **Two instances on one URI are one client**, so the second one's
  `clientOptions` must match the first's, or `connectRedis` refuses them.
- **`close()` on one connection is not `closeRedis()`.** The first gives back
  one holder; the second takes every client away from everybody.
- **A connect that `closeRedis()` interrupts rejects, with `CONNECTION`.** At
  shutdown a request still connecting fails rather than get a closed client;
  connecting again opens a fresh one, since the failure was the race and not
  the URI.
- **Rate limits.**

  - **GCRA is a rate, not a window count**: after an idle spell, the first
    `per` allows up to `burst + limit − 1` requests (9 for 5 a minute).
    `burst: 2` holds it down — [why](docs/troubleshooting.md#a-limit-allows-more-than-limit-requests-in-its-first-per).
  - **`per` is milliseconds**, and nothing can refuse `per: 60`, which limits
    almost nothing. `per: 60_000` is a minute — [more](docs/troubleshooting.md#a-limit-barely-limits-anything).
  - **`burst × per` is at most 9,007,199,254,740**, and `burst` defaults to
    `limit`, or the definition throws. `limit: 1_000, per: 86_400_000` rather
    than a million a year — [more](docs/troubleshooting.md#defineratelimit-archive-has-a-burst-of-1000000-and-a-per-of-31536000000ms-burst--per-must-be-at-most-9007199254740-for-the-script-to-count-exactly).
  - **The clock is the Redis server's**, so a failover to a server whose clock
    is behind holds spent buckets until it catches up, and more than one full
    refill behind allows an extra burst. Keep the servers on NTP — [more](docs/troubleshooting.md#every-limited-caller-has-to-wait-much-longer-than-per).
  - **Every process must use the same definition**: two rates under one `name`
    share one key. `name: 'login.v2'` when the rate changes a lot —
    [the key](docs/guide/guard/rate-limits.md#describing-a-limit).
  - **A cost beyond what is left is denied and counts nothing; one beyond the
    burst rejects with `COST`.** Check `cost <= (exportLimit.burst ?? exportLimit.limit)`
    where a request sets it — [more](docs/troubleshooting.md#consume-on-login-a-cost-must-be-a-whole-number-from-1-to-the-burst-of-5).
  - **A `consume` that timed out may still have counted.** `timeoutMs` stops
    the wait, not the script: Redis runs it once it gets to it. Failing open
    on `TIMEOUT` lets that request through *and* may spend its cost — [more](docs/troubleshooting.md#consume-on-login-redis-did-not-answer-within-200ms-the-script-may-still-run-and-count-this-cost).

- **Idempotency.**

  - **Synchronous work can lose the lease**: the renewal timer cannot fire
    while the event loop is blocked, so after a whole `lease` a repeat runs
    `work` again and the first rejects with `LEASE_LOST`. `await Bun.sleep(0)`
    between chunks, or a `Worker` — [the lease](docs/guide/guard/idempotency.md#the-lease).
  - **`ttl` is seconds; `lease` is milliseconds.** `ttl: 86_400` is a day;
    `lease: 86_400` is under a minute and a half — [choosing them](docs/guide/guard/idempotency.md#choosing-ttl-and-lease).
  - **A thrown error is not stored**, so the next repeat runs again. Return a
    failure that must replay as a union member of the schema — [example](docs/guide/guard/idempotency.md#a-failure-worth-replaying-is-a-result).
  - **A replay parses with today's schema**, and a stored result it refuses is
    `INVALID`, not run again. Add fields with `.optional()` or `.default()` —
    [changing the schema](docs/guide/guard/idempotency.md#changing-the-schema).
  - **A result must survive JSON**: a `z.date()` or a `bigint` is refused on
    the first run. `z.iso.datetime()` and a string — [more](docs/troubleshooting.md#run-on-orderscreate-the-result-does-not-match-the-schema-once-stored-as-json-so-it-was-not-stored-invalid_type).
  - **Fingerprint the raw body**, not `JSON.stringify` of a parsed one, or
    identical requests can mismatch. `{ fingerprint: await request.text() }` —
    [the fingerprint](docs/guide/guard/idempotency.md#the-fingerprint).
  - **Scope the key**: an `Idempotency-Key` is unique only to its client.
    `` key: (p) => `${p.user}/${p.key}` `` —
    [describing an operation](docs/guide/guard/idempotency.md#describing-an-operation).
  - **A Redis error after `work` means the work happened**, and the key may stay
    running until its lease lapses, then runs again. Make `work` safe to repeat
    where it can be — [the same request ran twice](docs/troubleshooting.md#the-same-request-ran-twice).
  - **`wait` holds the request open** while it polls. Keep it under your HTTP
    timeout: `wait: 2_000` — [waiting](docs/guide/guard/idempotency.md#waiting-for-a-running-key).
  - **`timeoutMs` bounds each command, not `work`.** A `TIMEOUT` while storing
    the result means `work` ran: a repeat replays it if the store landed, or
    runs `work` again once the lease lapses — [a deadline per command](docs/guide/guard/idempotency.md#a-deadline-per-command).

## Documentation

Presence (`definePresence`, `localPresence`): [docs/guide/presence.md](docs/guide/presence.md).

- [docs/README.md](docs/README.md) — the guide index: connections, caches,
  locks, pub/sub and [queues](docs/guide/queues.md), each with its options and a worked example, and the
  wiring pages for `defineRedis` and `openRedis`.
- [Wiring guides](docs/guide/wiring/configuration.md) — the configuration and
  its prefix, `redis.cache`, `redis.channels`, [`redis.limits` and
  `redis.idempotency`](docs/guide/wiring/guards.md), `redis.lock` and `redis.ping`,
  several Redis instances, and who closes what.
- [Rate limit and idempotency guides](docs/guide/guard/rate-limits.md) — GCRA,
  choosing a rate and the HTTP recipe; [quotas](docs/guide/guard/quotas.md), [unique counts](docs/guide/unique-counts.md),
  calendar-window caps with refunds; [idempotency](docs/guide/guard/idempotency.md),
  the storage, the fingerprint, `ttl` and `lease`;
  [testing](docs/guide/guard/testing.md) against a real Redis, started by
  `@softistx/redis/testing`.
- [docs/troubleshooting.md](docs/troubleshooting.md) — every error this
  package can raise, by the message you will see.
- [docs/roadmap.md](docs/roadmap.md) — what is coming, and what has been
  ruled out.

## License

MIT
