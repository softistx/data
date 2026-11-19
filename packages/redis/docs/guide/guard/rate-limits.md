# Rate limits

A rate limit says how often something may happen — five logins a minute per
address, ten exports a minute per user — and answers each attempt with
whether it is allowed, how much is left, and how long to wait.

```ts
import { RedisClient } from 'bun';
import { bindRateLimit, defineRateLimit } from '@softistx/redis';

export const loginLimit = defineRateLimit({
	name: 'login',
	key: (p: { ip: string }) => p.ip,
	limit: 5,
	per: 60_000,
});

const redis = new RedisClient(process.env.REDIS_URL);
const login = bindRateLimit(redis, loginLimit);

const result = await login.consume({ ip: '203.0.113.7' });
// { allowed: true, limit: 5, remaining: 4, resetAfter: 12000, retryAfter: 0 }
```

## Wired, or bound by hand

Two ways to get a bound limit. **Wired**: export the definition from a module,
hand the module to `defineRedis` as `limits`, and `openRedis` binds it under
the instance's `prefix` — `redis.limits.login`, see
[the wiring](../wiring/guards.md). **By hand**: `bindRateLimit(client, definition)`,
as in the example above, on any client, with no prefix. The two write
different keys under a prefix (`myapp:prod:login:…` against `login:…`), so
moving an application from one to the other restarts its counts.

## Describing a limit

`defineRateLimit` describes; it talks to nothing, and gives back a frozen copy
you can export and share between modules. It throws a bare `TypeError` for a
definition that could never work, so a mistake stops the process at import
rather than at the first request.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `name` | `string` | required | the key's prefix. Two limits must not share one. Not empty |
| `key` | `(params: P) => string` | required | the rest of the key, from whatever is limited. A function, so a renamed parameter is a compile error |
| `limit` | `number` | required | how many requests `per` allows, once refilled. A whole number, at least 1 |
| `per` | `number` | required | the window, **in milliseconds**. A whole number, at least 1 |
| `burst` | `number` | `limit` | how many may arrive at once from a full bucket. A whole number, at least 1 — see [Choosing `burst`](#choosing-burst) |

`burst × per` may be at most 9,007,199,254,740, and `burst × per ÷ limit` —
how long an empty bucket takes to refill — at most ten years; anything else
is a `TypeError` at definition, [in troubleshooting](../../troubleshooting.md#configuration).

```ts
interface RateLimitDefinition<P> {
	readonly name: string;
	readonly key: (params: P) => string;
	readonly limit: number;
	readonly per: number;
	readonly burst?: number;
}

function defineRateLimit<P>(definition: RateLimitDefinition<P>): RateLimitDefinition<P>;
```

A stored key is `` `<name>:<key(params)>` `` — the same shape as an
`@softistx/redis` cache's, so one naming scheme covers all three:

```ts
login.keyFor({ ip: '203.0.113.7' });   // 'login:203.0.113.7'
```

`bindRateLimit(client, definition)` — the by-hand way — takes any Bun `RedisClient`: one you made,
or the `client` of an `@softistx/redis` connection. It checks the definition
again, so one written by hand, without `defineRateLimit`, is refused the same
way — with `bindRateLimit` in the message instead.

```ts
function bindRateLimit<P>(
	client: RedisClient,
	definition: RateLimitDefinition<P>,
): BoundRateLimit<P>;

interface BoundRateLimit<P> {
	readonly definition: RateLimitDefinition<P>;
	keyFor(params: P): string;
	consume(params: P, cost?: number, options?: LimitCallOptions): Promise<LimitResult>;
	enforce(params: P, cost?: number, options?: LimitCallOptions): Promise<LimitResult>;
	peek(params: P, cost?: number, options?: LimitCallOptions): Promise<LimitResult>;
	reset(params: P): Promise<boolean>;
}
```

`definition` is the one it was bound with, read-only, so a consumer that is
handed the bound limit can read its policy without being handed the
definition too:

```ts
redis.limits.api.definition.limit; // 100
redis.limits.api.definition.per;   // 60_000
```

Wired through `openRedis`, it is the copy with the instance's prefix in its
name — `definition.name` is what is actually written — and it is frozen, so a
policy cannot be changed through it.

`cost` defaults to 1 — see [Costs](#costs) and [Four ways to ask](#four-ways-to-ask).

## How it counts: GCRA

The algorithm is GCRA, the generic cell rate algorithm. Think of a bucket
that holds `burst` requests and refills one request every
`per ÷ limit` milliseconds — the **interval**.

The bucket's state is the **theoretical arrival time** (TAT), the moment the
bucket would be full again. Each allowed request pushes it one interval
further (`cost` intervals, for a cost above 1). A request is allowed while the
TAT it would leave is no more than `burst` intervals ahead of now.

- **Exact integers.** An interval is rarely a whole number of microseconds —
  7 a second is 142857.142… µs — and a float cannot hold a sum of them near
  the present exactly, so the script counts in units of 1/limit of a
  microsecond instead, where one request is exactly `per × 1000` units. Redis
  holds one string per key, two integers: the latest server time the bucket
  has seen, in microseconds, and how far the TAT was beyond it, in those
  units.
  Nothing is rounded, so a burst taken one request at a time allows exactly
  the burst, at any rate — that is a spec, over thirteen awkward rates.
- **One script, one step.** Reading the state, deciding and writing it are
  one Lua script over one key, so two processes cannot both read the same
  state and both be allowed. Fifty concurrent calls from two connections against a
  burst of five allow exactly five — that is a spec.
- **The server's clock.** `now` is the Redis server's `TIME`, read inside the
  script. No host's clock is ever sent, so a host whose clock is a day wrong
  counts exactly like the others — also a spec. A server clock that goes
  back, by at most one full refill (`burst × per ÷ limit`), never refills:
  the bucket keeps the latest time it has seen, so two servers a second
  apart, alternating, allow exactly one burst — a spec too, where one
  full refill is exactly that second. Further back, the stored time fails
  the check below and the bucket reads as full: one jump allows one extra
  burst, and alternating clocks allow a burst at each switch.
- **Only its own state is trusted.** A stored value is used only if the
  script could have written it — two whole numbers in range, the bucket no
  fuller than its burst, its time no more than a full refill ahead. Any
  other string, from another program or a hand edit, reads as a full bucket,
  and the next allowed call replaces it with a key that expires. A key of
  another type (a hash, a list) is not read at all: the call fails with
  Redis's own `WRONGTYPE` error.
- **A denial writes nothing.** Neither does `peek`. A caller hammering a spent
  limit does not push its own wait further out.
- **Nothing left behind.** The key expires when the bucket would be full
  again (`PX`, rounded up to the millisecond), so a limit nobody is using
  holds no key, and `resetAfter` is never shorter than the key's `PTTL`.
- **Loaded by its SHA-1.** The script is sent with `EVALSHA`; only when Redis
  answers `NOSCRIPT` — after a restart, a failover or a `SCRIPT FLUSH` — is
  the source sent with `EVAL`, which caches it again.

### What the numbers mean

| `LimitResult` | |
| --- | --- |
| `allowed` | whether this call was allowed — and, for `consume`, counted |
| `limit` | the burst: how many requests a full bucket holds |
| `remaining` | how many requests of cost 1 would be allowed now, after this one |
| `resetAfter` | milliseconds until the bucket is full again; `0` when it is |
| `retryAfter` | milliseconds until this call would be allowed; `0` when it was |

Every duration is a delay, rounded **up** to the millisecond: sleeping
`retryAfter` and trying again is always enough. None is a `Date` — a date
would be the server's time read on your host, and carry whatever the two
clocks disagree by.

For `limit: 5, per: 60_000`:

```ts
const ip = { ip: '203.0.113.7' };
await login.consume(ip);   // remaining 4, resetAfter 12000
await login.consume(ip);   // remaining 3, resetAfter 24000
// … three more, the last with remaining 0 …
await login.consume(ip);   // allowed false, remaining 0, retryAfter ≈ 12000
```

### Choosing `burst`

`burst` is how much may arrive at once; `limit` and `per` are the rate after.

```ts
// Ten exports a minute, but twenty at once is fine — a user who was away.
defineRateLimit({ name: 'export', key, limit: 10, per: 60_000, burst: 20 });

// Five logins a minute, never more than two back to back.
defineRateLimit({ name: 'login', key, limit: 5, per: 60_000, burst: 2 });
```

**GCRA is a rate, not a counter of fixed windows.** From a full bucket a
caller gets `burst` at once, then one every interval — so in the first `per`
it can make up to `burst + limit − 1` requests. For `limit: 5, per: 60_000`
that is 5 at once and 4 more at 12, 24, 36 and 48 s: 9 in the first minute,
then 5 a minute. A lower `burst` is how to hold the first minute down.

## Costs

A call can count for more than one request: an export of 500 rows, a batch of
five messages.

```ts
import { RedisClient } from 'bun';
import { bindRateLimit, defineRateLimit } from '@softistx/redis';

const exportLimit = defineRateLimit({
	name: 'export',
	key: (p: { org: string; user: string }) => `${p.org}/${p.user}`,
	limit: 10,
	per: 60_000,
	burst: 20,
});

const redis = new RedisClient(process.env.REDIS_URL);
const exports = bindRateLimit(redis, exportLimit);

// An export of 500 rows counts as five requests of 100 rows.
const result = await exports.consume({ org: 'acme', user: 'u1' }, 5);
// { allowed: true, limit: 20, remaining: 15, … } from a full bucket
```

`cost` is a whole number from 1 to the burst. A cost above the burst could
never be allowed — no bucket holds more — so it is refused rather than
denied forever. A cost that does not fit in what is left is **denied and
counts nothing**: with 2 remaining, `consume(params, 3)` is denied and 2 stay
remaining.

A cost is often computed from a request, so a refusal is a `GuardError` with
code `COST`, and the promise rejects — nothing is sent to Redis.

## A policy given per call

`consumeRateLimit` is for a caller whose limit is not known at import: a store
behind a framework's `consume(key, { limit, windowMs })`, or a limit read from
a plan at run time. Nothing is defined or bound; the key is the whole stored
key, and the answer is the same `LimitResult` as `consume`, from the same
script.

```ts
import { consumeRateLimit } from '@softistx/redis';

const store = {
	async consume(key: string, { limit, windowMs }: { limit: number; windowMs: number }) {
		const r = await consumeRateLimit(client, { key: `fields:${key}`, limit, per: windowMs });
		return { allowed: r.allowed, retryAfter: r.retryAfter };
	},
};
```

It takes `{ key, limit, per, burst?, cost?, timeoutMs?, name? }` (`per` in
milliseconds; `cost` from 1 to the burst, default 1; `name` a label for errors, default `"per-call limit"`, never the key). Keep one `limit`, `per`
and `burst` per key: the bucket stores a time, not its policy, so a changed
policy reads the same state at another rate. A policy that could never work is
a `TypeError`, a bad `cost` is `COST`, a spent deadline `TIMEOUT`; the errors
name the call's optional `name` (a label for logs, default `'per-call limit'`), never the key. It takes a bare client and the whole stored key, so a `defineRedis` instance prefix is not applied: prefix the key yourself. For a limit fixed in code, prefer
`defineRateLimit`, which also gives `enforce`, `peek` and `reset`.

## Four ways to ask

```ts
const params = { ip: '203.0.113.7' };          // what `loginLimit`'s key takes
const counted = await login.consume(params);   // counts it if allowed
const enforced = await login.enforce(params);  // counts it, or throws RATE_LIMITED
const peeked = await login.peek(params);       // what consume would say; counts nothing
const wasSet = await login.reset(params);      // refills the bucket
```

- `enforce` suits code where a denial is exceptional: a background job, an
  internal call. Its `GuardError` carries `retryAfter`.
- `peek(params, 0)` reads the bucket as it is — `remaining` and `resetAfter`
  — for a page that shows "3 attempts left" before anyone submits.
- `reset` is a support action — "unlock this account" — or the end of a
  successful login, when failed attempts are what you limit.

```ts
// Limit failed logins only. `redis` and `loginLimit` are from the first
// block; `checkPassword` is your own.
const failures = bindRateLimit(redis, loginLimit);

async function signIn(ip: string, user: string, password: string) {
	const before = await failures.peek({ ip }, 1);
	if (!before.allowed) {
		return { ok: false as const, retryAfter: before.retryAfter };
	}
	if (await checkPassword(user, password)) {
		await failures.reset({ ip });
		return { ok: true as const };
	}
	await failures.consume({ ip });
	return { ok: false as const, retryAfter: 0 };
}
```

## A deadline per call

`consume`, `enforce` and `peek` take a third argument, `{ timeoutMs }`: how
long to wait for Redis before rejecting with `GuardError` `TIMEOUT`. Without
it a call waits as long as Bun's client does — through a reconnect, say —
which can hold a request open far longer than a limit is worth.

```ts
import { GuardError } from '@softistx/redis';

async function allowLogin(ip: string): Promise<boolean> {
	try {
		return (await login.consume({ ip }, 1, { timeoutMs: 200 })).allowed;
	} catch (error) {
		// Fail open: a slow Redis lets the login through rather than block it.
		if (error instanceof GuardError && error.code === 'TIMEOUT') return true;
		throw error;
	}
}
```

- **The script may still run.** The timeout stops the wait, not the command:
  it was sent, Bun's client cannot withdraw it, and Redis runs it whenever
  it gets to it. So a `consume` or an `enforce` that timed out **may still
  have counted its cost** — failing open lets the request through *and* may
  spend a token for it; failing closed refuses a request that may not have
  been counted. A `peek` counts nothing either way.
- **It is per call, not per definition or per Redis.** The same limit is
  usually checked with different stakes — a login page that fails open, an
  export that fails closed — and the call site is where that is decided. A
  value that may be missing passes as it is: `{ timeoutMs: config.redisTimeout }`.
- `timeoutMs` is a whole number of milliseconds, 1 or more; anything else —
  0, a fraction, `NaN`, a string — rejects with a `TypeError` before anything
  is sent. Left out, or `undefined`, there is no deadline.
- `TIMEOUT` names the definition, never the key: `consume on "login": Redis
  did not answer within 200ms; the script may still run, and count this cost`.

## HTTP: headers for any framework

A 429 should say when to come back. The recipe below turns a `LimitResult`
into headers; it is plain `Headers`, so it fits `Bun.serve`, Hono, Elysia or
anything that speaks the Fetch API.

```ts
import type { LimitResult } from '@softistx/redis';

/** The draft-standard RateLimit-* headers, and Retry-After on a denial. */
export function rateLimitHeaders(result: LimitResult): Headers {
	const headers = new Headers({
		'RateLimit-Limit': String(result.limit),
		'RateLimit-Remaining': String(result.remaining),
		'RateLimit-Reset': String(Math.ceil(result.resetAfter / 1000)),
	});
	if (!result.allowed) {
		headers.set('Retry-After', String(Math.ceil(result.retryAfter / 1000)));
	}
	return headers;
}
```

- `Retry-After` and `RateLimit-Reset` are **seconds** in HTTP, and a delay,
  not a date — which is why they are `Math.ceil(ms / 1000)`: rounding down
  would tell a client to come back before it may.
- Both are delays already, so no clock is involved: the client counts from
  when it read the response.

The snippets below are not standalone: they use `login` from the first block
on this page and `rateLimitHeaders` from the block just above.
`handleLogin(request)` stands for your own handler, and `app` for your Hono
app.

With `Bun.serve`:

```ts
Bun.serve({
	routes: {
		'/login': {
			async POST(request, server) {
				const ip = server.requestIP(request)?.address ?? 'unknown';
				const result = await login.consume({ ip });
				const headers = rateLimitHeaders(result);
				if (!result.allowed) {
					return new Response('Too many attempts', { status: 429, headers });
				}
				const response = await handleLogin(request);
				for (const [name, value] of headers) response.headers.set(name, value);
				return response;
			},
		},
	},
});
```

With Hono, the same as a middleware:

```ts
import { createMiddleware } from 'hono/factory';

export const limitLogins = createMiddleware(async (c, next) => {
	const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
	const result = await login.consume({ ip });
	for (const [name, value] of rateLimitHeaders(result)) c.header(name, value);
	if (!result.allowed) return c.text('Too many attempts', 429);
	await next();
});
```

Trust `x-forwarded-for` only behind a proxy you run: a client can send any
value, and each value is a fresh bucket.

With `enforce`, in a Hono app's error handler:

```ts
import { GuardError } from '@softistx/redis';

app.onError((error, c) => {
	if (error instanceof GuardError && error.code === 'RATE_LIMITED') {
		c.header('Retry-After', String(Math.ceil((error.retryAfter ?? 0) / 1000)));
		return c.text('Too many requests', 429);
	}
	if (error instanceof GuardError && error.code === 'COST') {
		return c.text('That request is larger than this limit allows', 400);
	}
	throw error;
});
```

## Errors

| Code | When | Message |
| --- | --- | --- |
| `RATE_LIMITED` | `enforce` found the limit spent | `enforce on "login": the limit of 5 per 60000ms is spent; retryAfter says when to try again` |
| `COST` | a cost outside 1 (0 for `peek`) to the burst | `consume on "login": a cost must be a whole number from 1 to the burst of 5` |
| `TIMEOUT` | Redis did not answer within the call's `timeoutMs` | `consume on "login": Redis did not answer within 200ms; the script may still run, and count this cost` (`peek`: `… nothing was counted`) |

A `GuardError` names the **definition**, never the key or the params: those
came from a request — an address, a user id — and a log line is no place for
them. Every message, with its fix, is in
[troubleshooting](../../troubleshooting.md).
