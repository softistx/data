# Pub/sub

Telling other processes that something happened, with the payload described
by a schema on both ends.

## The smallest thing that works

```ts
import { z } from 'zod';
import { connectRedis, defineChannel, publish, subscribe } from '@softistx/redis';

export const userCreated = defineChannel({
	name: 'user.created',
	schema: z.object({ id: z.string(), email: z.string() }),
});

const redis = await connectRedis(process.env.REDIS_URL!);

await using running = await subscribe(redis.client, userCreated, (user) => {
	console.log('welcome', user.email); // typed by the schema
});

await publish(redis.client, userCreated, {
	id: 'u1',
	email: 'ada@example.com',
});
```

`defineChannel` talks to nothing, so the same definition is imported by the
publisher and by the subscriber and neither spells the channel's name.

## The signatures

```ts
import type { RedisClient } from 'bun';
import type { z } from 'zod';

interface ChannelDefinition<S extends z.ZodType> {
	readonly name: string;
	readonly schema: S;
	readonly ttl?: never;
	readonly lease?: never;
	key?(message: z.output<S>): string; // the selector of keyed streams
	fallback?: 'local'; // see Keyed streams
	onNoLocalReader?: 'throw' | 'drop'; // with fallback; default 'throw'
}

function defineChannel<S extends z.ZodType>(
	definition: ChannelDefinition<S>,
): ChannelDefinition<S>;

function publish<S extends z.ZodType>(
	client: RedisClient,
	channel: ChannelDefinition<S>,
	payload: z.output<S>,
): Promise<number>;

function subscribe<S extends z.ZodType>(
	client: RedisClient,
	channel: ChannelDefinition<S>,
	handler: (payload: z.output<S>) => void | Promise<void>,
	options?: SubscribeOptions,
): Promise<Subscription>;

interface SubscribeOptions {
	onError?: (error: unknown, raw: string) => void;
}

interface Subscription extends AsyncDisposable {
	readonly channel: string;
	close(): Promise<void>;
}
```

`ttl?: never` on a definition is not decoration: a
[`CacheDefinition`](cache.md) is otherwise structurally a channel — same
`name`, same `schema` — and `publish(client, someCache, …)` would compile and
publish on a channel named after the cache. That line is what refuses it.

## Publishing

```ts
const handed = await publish(redis.client, userCreated, user);
// how many subscribers Redis handed the message to — 0 when nobody listens
```

The payload is checked against the schema **before** it is published:

```ts
import { RedisError } from '@softistx/redis';

try {
	await publish(redis.client, userCreated, { id: 'u1' } as never);
} catch (error) {
	if (error instanceof RedisError && error.code === 'INVALID') {
		// Nothing was published.
	}
}
```

The number that comes back is **not a delivery guarantee**. Redis pub/sub is
fire-and-forget: a subscriber that is not connected at that instant never
sees the message, and nothing is replayed. Where a message must not be lost,
a stream or a queue is the right tool, not this.

## Subscribing

```ts
const running = await subscribe(
	redis.client,
	userCreated,
	async (user) => {
		await sendWelcome(user.email);
	},
	{ onError: (error, raw) => console.warn('dropped', raw, error) },
);

running.channel; // 'user.created'
await running.close(); // idempotent
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `onError` | `(error: unknown, raw: string) => void` | writes to `console.error` | called **instead of** the handler for a message that does not match the schema, and after a handler that throws. `raw` is the message as it arrived |

`onError` is the only place a handler's failure can go: a listener runs with
nobody to await it, and Bun ends the process on an unhandled rejection. Two
things reach it:

```ts
const errors: unknown[] = [];

await using _running = await subscribe(
	redis.client,
	userCreated,
	() => {
		throw new Error('handler failed');
	},
	{ onError: (error) => errors.push(error) },
);
// A message another service published under an older shape arrives here as
// a `RedisError` with code 'INVALID'; the handler above never runs for it.
```

An `onError` that throws is caught too, and reported to `console.error`: the
last resort cannot be allowed to end the process either.

`subscribe` **duplicates** the client, because a subscriber connection can
run no other command — Redis's own rule. Every `subscribe` on one client (and
every `redis.channels.<key>.subscribe` of its wiring) shares **one** such
connection, the one `createRawSubscriber` keeps: it subscribes again after a
Redis restart or an outage longer than Bun's reconnect budget, and a message
published while it was down is lost (at most once). The last `close()` closes
the connection; the client you passed in is untouched and is still the one to
`publish` with.

- A message is decoded and checked with the channel's schema before your
  handler runs; a decode or schema error, or a throwing handler, goes to the
  subscription's `onError(error, raw)`, never into the connection.
- Connection errors (a drop Bun gave up on, a refused SUBSCRIBE) have no
  message to go with: they go to `onConnectionError(error)` of every
  subscription of the client, `console.error` by default.
- `subscribe` resolves once SUBSCRIBE went through, or once Bun's reconnect
  budget is spent (about 10–30 s with the default `maxRetries`); it then
  listens as soon as Redis is back. Pass `signal` to bound it: aborting
  rejects with the signal's reason and closes the subscription.
- Two subscriptions to one channel on one client share one connection, so they
  count once in `publish`'s result.

```ts
await using running = await subscribe(redis.client, userCreated, handle);
// closed at the end of the scope
```

## A real one: a worker beside a server

The definition, shared:

```ts
// events.ts
import { z } from 'zod';
import { defineChannel } from '@softistx/redis';

export const userCreated = defineChannel({
	name: 'user.created',
	schema: z.object({ id: z.string(), email: z.string() }),
});
```

The server, publishing after a write:

```ts
import { Hono } from 'hono';
import { connectRedis, publish } from '@softistx/redis';
import { userCreated } from './events';

const redis = await connectRedis(process.env.REDIS_URL!);
const app = new Hono();

app.post('/users', async (c) => {
	const user = await createUser(await c.req.json());
	await publish(redis.client, userCreated, user);
	return c.json(user, 201);
});
```

The worker, reacting:

```ts
import { closeRedis, connectRedis, subscribe } from '@softistx/redis';
import { userCreated } from './events';

const redis = await connectRedis(process.env.REDIS_URL!);

const running = await subscribe(
	redis.client,
	userCreated,
	async (user) => {
		await sendWelcome(user.email);
	},
	{ onError: (error, raw) => console.error('user.created dropped', raw, error) },
);

process.on('SIGTERM', () => {
	void running.close().then(() => closeRedis());
});
```

## Errors

| `RedisErrorCode` | When | Where it surfaces |
| --- | --- | --- |
| `INVALID` | a payload does not match the channel's schema | thrown by `publish`; handed to `onError` on the subscribing side |
| `CLOSED` | `subscribe()` on a closed `createRawSubscriber` | thrown by `subscriber.subscribe` |

`error.key` is the channel's name. `defineChannel` refuses an empty name with
a `TypeError`, at definition time.

## Dynamic raw channels

`subscribe` parses every message with a channel's schema. When the names are known only at runtime (`room:42`) or the
messages have a codec of your own, use one shared subscriber and raw strings:

```ts
import { createRawSubscriber, publishRaw } from '@softistx/redis';

const subscriber = createRawSubscriber(redis.client, {
	// drops Bun gave up on, refused SUBSCRIBEs, throwing or rejecting handlers
	onError: (error, { channel, raw }) => log.warn({ channel, raw }, error),
});

const room = subscriber.subscribe(`room:${id}`, async (raw) => socket.send(raw), {
	signal: request.signal, // closes the subscription when aborted
});
await subscriber.ready(); // the SUBSCRIBE and UNSUBSCRIBE commands issued so far are done

await publishRaw(redis.client, `room:${id}`, myCodec.encode(event)); // a string, as is

await room.close();       // the last close of a name sends UNSUBSCRIBE
await subscriber.close(); // closes the one connection; idempotent
```

- **One connection.** (`subscribe` shares one the same way, per client.) The first `subscribe()` duplicates the client once.
  Handlers of the same name share one SUBSCRIBE (counted); a name is
  unsubscribed when its last handler closes. The subscriber is
  `AsyncDisposable`, like each `Subscription`.
- **Reconnects.** Bun reconnects a dropped connection but does not restore its
  subscriptions: the subscriber subscribes every live name again when the
  connection is back, once per message. When Bun gives up (its `maxRetries`
  spent, about 30 s by default) or Redis was down at the first `subscribe()`,
  the subscriber opens a new connection itself, after a backoff of 250 ms
  doubling up to 10 s, until Redis answers; names added or closed meanwhile
  are honoured. The timer is unref'd and `close()` clears it.
- **At most once.** A message published while the connection is down is lost.
  Nothing replays it.
- **Errors.** `onError(error, { channel?, raw? })` receives the connection and
  command errors (no `channel`), and what a handler throws or rejects with
  (`channel` and `raw` set). A quick drop that Bun recovers by itself is not an
  error: only a connection it gives up on is reported, and a failed attempt to
  reopen may be reported more than once. The other handlers of the name still
  hear the message. The default `onError` writes to `console.error`.
- **`ready()`** resolves once the commands issued so far are done, a
  `Subscription.close()` included (which itself waits at most one second), or
  once Bun's reconnect budget is spent (about 10–30 s with default
  `maxRetries`); it then listens as soon as Redis is back. It never rejects.
- **Closing.** `subscribe()` on a closed subscriber throws a `RedisError` with
  `code: 'CLOSED'`. The subscriber is not closed by `openRedis(...).close()`:
  close it before the client.
- `publishRaw(client, name, raw)` gives the number of subscribers Redis handed
  the message to, like `publish`.

## Keyed streams

A definition may carry a `key(message)` selector. Through the wiring it gives
`redis.channels.<name>.stream(key)`, an async iterator of the messages of one
room, user or document over a single shared subscription, with an immediate
`return()`, a bounded buffer and an opt-in in-process fallback (`fallback: 'local'`)
when Redis is down.
See [Keyed streams](wiring/channels.md#keyed-streams). With no Redis at all,
[`localChannels`](wiring/channels.md#local-channels-without-redis) runs the same
definitions in process.

## Next

- [Connections](connections.md) — one client per URI, and what `close()`
  means for a subscription.
- [Caches](cache.md) — the same `define`/`bind` shape for stored values.
- [Troubleshooting](../troubleshooting.md) — a message nobody received.
