# Quotas

A quota caps how much a key may use in a calendar window — 200 AI calls a day
per workspace, 50 exports a month per account — and counts units you can give
back when the work fails.

```ts
import { RedisClient } from 'bun';
import { bindQuota, defineQuota } from '@softistx/redis';

export const aiDaily = defineQuota({
	name: 'ai.cap',
	key: (p: { workspaceId: string }) => p.workspaceId,
	cap: 200,
	window: 'utc-day',
});

const redis = new RedisClient(process.env.REDIS_URL);
const ai = bindQuota(redis, aiDaily);

const result = await ai.reserve({ workspaceId: 'w1' });
// { allowed: true, cap: 200, used: 1, remaining: 199, resetAfter: 41_000_000, period: 20_400 }
```

## A quota or a rate limit

A [rate limit](rate-limits.md) is GCRA: a bucket that refills continuously, so
"5 a minute" means one more every 12 seconds. A quota is a **calendar-window
cap**: the count starts at 0 when the window starts and ends at 00:00 UTC for
everybody. A quota also takes units **back** (`release`); a rate limit never
does. Use a rate limit to smooth traffic, a quota for a budget.

## Bound by hand

Quotas are not wired through `defineRedis` or `openRedis` yet (see the
[roadmap](../../roadmap.md)): `bindQuota(client, definition)` takes any Bun
`RedisClient` and writes **no instance prefix**. If the keys must live under
one, put it in `name`:

```ts
defineQuota({ name: 'myapp:prod:ai.cap', key, cap: 200, window: 'utc-day' });
```

## Describing a quota

`defineQuota` describes; it talks to nothing, and gives back a frozen copy. It
throws a bare `TypeError` for a definition that could never work, so a mistake
stops the process at import.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `name` | `string` | required | the key's prefix. Two quotas must not share one. Not empty |
| `key` | `(params: P) => string` | required | the rest of the key, from whatever is counted. A function, so a renamed parameter is a compile error |
| `cap` | `number` | required | units one window allows. A whole number, at least 1 |
| `window` | `'utc-day' \| number` | required | `'utc-day'`, or a length **in milliseconds** (a whole number, 1 to ten years) aligned on the epoch |

```ts
interface QuotaDefinition<P> {
	readonly name: string;
	readonly key: (params: P) => string;
	readonly cap: number;
	readonly window: 'utc-day' | number;
}

function defineQuota<P>(definition: QuotaDefinition<P>): QuotaDefinition<P>;
function bindQuota<P>(client: RedisClient, definition: QuotaDefinition<P>): BoundQuota<P>;
```

`bindQuota` checks the definition again, so one written by hand is refused the
same way, with `bindQuota` in the message. A stored key is
`<name>:<key(params)>:<period>`; `keyFor(params)` gives it without the period.
Windows are aligned on the epoch of the **Redis server's clock**: a
`window: 3_600_000` ends on the hour, whatever time the process started.

## The calls

```ts
interface BoundQuota<P> {
	readonly definition: QuotaDefinition<P>;
	keyFor(params: P): string;
	reserve(params: P, cost?: number, options?: QuotaCallOptions): Promise<QuotaResult>;
	enforce(params: P, cost?: number, options?: QuotaCallOptions): Promise<QuotaResult>;
	peek(params: P, cost?: number, options?: QuotaCallOptions): Promise<QuotaResult>;
	release(params: P, options?: QuotaReleaseOptions): Promise<void>;
	reset(params: P): Promise<boolean>;
}
```

| Call | Counts | Effect |
| --- | --- | --- |
| `reserve(params, cost = 1)` | yes, if it fits | atomic check and count. A refusal counts nothing, and a cost is refused whole: with 2 left, a cost of 3 takes nothing |
| `enforce(params, cost = 1)` | yes, if it fits | as `reserve`, but throws `GuardError` `QUOTA_EXCEEDED` when it does not fit; `retryAfter` is the milliseconds to the window's end |
| `peek(params, cost = 1)` | no | whether `cost` would fit now. `cost` may be `0`: it reads the count |
| `release(params, { cost = 1, period })` | gives back | refunds units; never below 0, and creates no key |
| `reset(params)` | empties | the current window's count. Resolves to whether there was one |

Every call but `reset` takes `{ timeoutMs }`; `release` takes it with `cost`
and `period`.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `cost` (on `release`) | `number` | `1` | units to give back; use the cost that was reserved |
| `period` (on `release`) | `number` | the current window | the `period` the reservation returned |
| `timeoutMs` | `number` | none | milliseconds to wait for Redis before rejecting with `GuardError` `TIMEOUT`. A whole number, 1 or more |

### What the result means

| `QuotaResult` | |
| --- | --- |
| `allowed` | whether the cost fitted — and, for `reserve`, was counted |
| `cap` | the definition's cap |
| `used` | units counted in this window, including this call's if it was allowed |
| `remaining` | `cap - used`, never below 0 |
| `resetAfter` | milliseconds until this window ends and the count starts again. A delay, never a date |
| `period` | the window's number: the server's time divided by the window, rounded down. Give it back to `release` |

### Releasing into the right window

A reservation made at 23:59:59 and refunded after midnight must not take a
unit out of the new day. Give `release` the `period` the reservation returned,
and the refund lands in the window it came from — even when that window is
over.

```ts
const held = await ai.reserve({ workspaceId }, 3);
// … later, possibly after the boundary:
await ai.release({ workspaceId }, { cost: 3, period: held.period });
```

Without `period`, the refund goes to the current window.

## A daily AI cap in a Hono route

Reserve before the call, release when it fails, and answer a refusal with a
402 that says when the cap resets.

```ts
import { Hono } from 'hono';
import { RedisClient } from 'bun';
import { bindQuota, defineQuota } from '@softistx/redis';

const aiDaily = defineQuota({
	name: 'ai.cap',
	key: (p: { workspaceId: string }) => p.workspaceId,
	cap: 200,
	window: 'utc-day',
});
const ai = bindQuota(new RedisClient(process.env.REDIS_URL), aiDaily);

async function callProvider(prompt: string): Promise<string> {
	return `answer to ${prompt}`;
}

const app = new Hono();

app.post('/workspaces/:id/ask', async (c) => {
	const params = { workspaceId: c.req.param('id') };
	const held = await ai.reserve(params);
	if (!held.allowed) {
		return c.json(
			{ error: 'Daily AI quota spent', resetAfter: held.resetAfter },
			402,
			{ 'Retry-After': String(Math.ceil(held.resetAfter / 1000)) },
		);
	}
	try {
		const { prompt } = await c.req.json<{ prompt: string }>();
		return c.json({ answer: await callProvider(prompt), remaining: held.remaining });
	} catch (error) {
		await ai.release(params, { period: held.period });
		throw error;
	}
});
```

With `enforce`, the refusal is an exception instead:

```ts
import { GuardError } from '@softistx/redis';

try {
	await ai.enforce({ workspaceId: 'w1' });
} catch (error) {
	if (error instanceof GuardError && error.code === 'QUOTA_EXCEEDED') {
		const seconds = Math.ceil((error.retryAfter ?? 0) / 1000);
		// answer 402 or 429, with seconds as Retry-After
	}
	throw error;
}
```

## Costs

A cost is a whole number from 1 to the cap (from 0 for `peek`); `release`
takes the same range. Anything else rejects with `GuardError` `COST` before
anything is sent to Redis.

```ts
await ai.reserve({ workspaceId: 'w1' }, 5);   // a five-unit job
await ai.peek({ workspaceId: 'w1' }, 0);       // read the count, change nothing
```

## A deadline per call

`{ timeoutMs }` stops the wait, not the script. A `reserve` or `enforce` that
timed out **may still have counted** its cost, and a `release` that timed out
may still give the units back. A `peek` that timed out counted nothing. See
[troubleshooting](../../troubleshooting.md#quotas).

## How it counts

One Lua script per call, over one key per window: the check and the count
cannot be separated by another process (twenty concurrent reserves against a
cap of 3 allow exactly 3 — a spec). The time is the Redis server's `TIME`, so
every process agrees. The key expires after the next window, so an idle quota
leaves nothing behind.
