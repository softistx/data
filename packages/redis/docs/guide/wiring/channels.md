# Channels

`redis.channels.<key>` is one of the application's channels, bound to the right
client, carrying the deployment's prefix in its name, and handing back
subscriptions it will close if nobody else does.

```ts
import { openRedis, defineRedis } from '@softistx/redis';
import * as channels from './channels';

const redis = await openRedis(
	defineRedis({ uri: process.env.REDIS_URL!, prefix: 'myapp:prod', channels }),
);

await redis.channels.created.subscribe((user) => sendWelcome(user.email));
await redis.channels.created.publish({ id: 'ada', email: 'ada@example.com' });
```

The key is the name the definition is **exported** by, and the payload is
typed by the schema it was defined with — in the handler as much as at the
`publish`. Pub/sub itself is described in the [channels guide](../channels.md); this
page is about what the wiring adds.

## What is on a channel

| Member | | |
| --- | --- | --- |
| `name` | `string` | the channel's name in Redis, prefix included — `myapp:prod:user.created` |
| `publish(payload)` | `Promise<number>` | checks the payload against the schema, publishes it, and gives back the number of subscribers Redis handed it (two subscriptions to one channel on one client share one connection, so they count once) to |
| `subscribe(handler, options?)` | `Promise<Subscription>` | listens, each message parsed by the schema, and records the subscription |
| `stream(key, options?)` | `AsyncGenerator<T>` | the messages whose `key` selector gives `key`; see [Keyed streams](#keyed-streams) |
| `close()` | `Promise<void>` | stops every stream of the channel and closes their shared subscription |

`publish`'s number is **not** a delivery guarantee: Redis pub/sub is
fire-and-forget, a subscriber that is not connected at that instant never sees
the message, and nothing is stored or replayed.

| `SubscribeOptions` | Type | Default | Effect |
| --- | --- | --- | --- |
| `onError` | `(error: unknown, raw: string) => void` | `console.error` | called **instead of** the handler for a message the schema refuses, and for an error the handler throws |
| `onConnectionError` | `(error: unknown) => void` | `console.error` | the shared subscriber connection's errors (a drop Bun gave up on, a refused SUBSCRIBE), for every subscription of the client |
| `signal` | `AbortSignal` | none | bounds the wait for SUBSCRIBE and closes the subscription when aborted; `redis.close()` during a pending subscribe rejects it with `CLOSED` |

```ts
await redis.channels.created.subscribe(
	(user) => sendWelcome(user.email),
	{ onError: (error, raw) => log.warn({ channel: 'user.created', raw }, error) },
);
```

A handler's error has nowhere else to go — nobody is awaiting it — and Bun
ends the process on an unhandled rejection, so it is reported rather than
dropped.

## The subscriptions it keeps

```ts
const running = await redis.channels.created.subscribe(handler);
// …
await running.close();            // early, by the caller

await redis.close();                // or later, for the ones nobody closed
```

`subscribe` records the subscription — so `redis.close()` closes whatever is
left — and gives back the plain `Subscription` of [`subscribe`](../channels.md)
with `close` and `Symbol.asyncDispose` replaced by ones that tell the wiring
first. Everything else on it, `channel` included, is the original's: the copy is
built with `Object.create` over it rather than a spread, so a member added
later is not frozen into a snapshot. A subscription is therefore closed early,
or held with `await using`, exactly as it would be without the wiring.

Each subscription holds a connection **duplicated** from the client, because a
subscriber connection can run no other command; that is what a forgotten one
costs, and why the wiring tracks them at all.

Closing twice is safe: the wiring forgets a subscription the caller closed, and
the subscription's own `close` is memoised.

```ts
{
	await using redis = await openRedis(config);
	await redis.channels.created.subscribe(handler);
	await redis.channels.created.publish(user);
}   // the subscription and the client are given back here
```

## Keyed streams

An application that serves live updates per room, user or document does not
want one Redis subscription per client. Give the channel a `key` selector, and
read `stream(key)` as an async iterator:

```ts
export const roomChanged = defineChannel({
	name: 'room.changed',
	schema: z.object({ roomId: z.string(), text: z.string() }),
	key: (change) => change.roomId,
});

// A GraphQL subscription resolver, as it is:
const Subscription = {
	roomChanged: {
		subscribe: (_: unknown, args: { roomId: string }) =>
			redis.channels.roomChanged.stream(args.roomId),
		resolve: (change: { roomId: string; text: string }) => change,
	},
};

// Or by hand:
for await (const change of redis.channels.roomChanged.stream('r1')) {
	console.log(change.text); // only the messages of room r1
}
```

- **One subscription per process.** The first read of the first iterator opens
  it; it is fanned out in memory to the iterators whose key matches, and the
  last iterator to leave closes it.
- **Leaving is immediate.** `return()`, `throw()` and `await using` release the
  iterator's listener even while it waits for a message, and a pending
  `next()` completes with `done: true`. A client that disconnects frees its
  resources without waiting for the next message. Messages already queued
  and unread at that moment are dropped.
- **A bounded buffer.** `stream(key, { bufferSize })` (default 256, at least
  1) keeps that many unread messages; a reader slower than the publishers
  loses the oldest.
- **Waiting for the subscription: `ready()`.** The first `next()` does not wait
  for the SUBSCRIBE, and pub/sub keeps nothing, so a message published in that
  window is lost. When a flow must publish *after* the subscriber listens (an
  event a subscription triggers itself), `await` the iterator's `ready()`: it
  starts the subscription if no read has, and resolves once Redis confirmed it.
  It joins the subscription another iterator already opened, resolves at once
  on an iterator or channel that is closed, and rejects with the subscribe
  error when it fails (the failure is forgotten, so a later iterator tries
  again).

  ```ts
  const changes = redis.channels.roomChanged.stream('r1');
  await changes.ready(); // SUBSCRIBE is confirmed
  await redis.channels.roomChanged.publish({ roomId: 'r1', text: 'hi' });
  const first = await changes.next(); // hears it
  ```

- **Redis down.** The first `next()` starts the subscribe but never waits for
  it (against an unreachable server it takes about 30 s to fail): a message
  delivered locally, or already queued, is returned at once. A failed
  subscribe is forgotten, the iterator is not refused, and the next iterator
  tries again. A message another process publishes through Redis before the
  subscribe has completed is not seen. `publish` throws as it always
  did, unless the definition says `fallback: 'local'`: then a `publish` that
  fails on the transport hands the parsed message to this process's open
  iterators of its key and resolves with `0`. A message the schema refuses, or
  a key nobody here reads, still throws. `close()` (the channel's, and
  `redis.close()`) does not wait for a subscribe still in flight either: the
  iterators end at once and a subscription that resolves late is closed in the
  background. `onNoLocalReader: 'drop'` (with `fallback: 'local'`) makes a
  `publish` that no local stream reads resolve with `0` instead of throwing, for
  fire-and-forget events; the default is `'throw'`. See
  [the trap](../../../README.md#traps).
- **bufferSize.** A whole number of at least 1, else a `TypeError`.
- **Closing.** `redis.channels.roomChanged.close()` ends every stream of the
  channel, idle or not (a later `stream()` starts afresh); `redis.close()` does
  the same for all channels, and a `stream()` asked for afterwards ends at
  once.
- **Registering.** An iterator takes its listener, and opens the subscription,
  on its first read; one returned before then holds nothing.
- **No `key`, no stream.** `stream()` on a channel defined without a `key`
  throws a `TypeError` ([troubleshooting](../../troubleshooting.md)).

## Local channels, without Redis

`localChannels({ channels })` runs the same channel definitions on an
in-process transport, so an application with no Redis configured (a
development run, a spec, a single process) keeps its `publish` and
`stream(key)` code unchanged. There is no client to build and nothing to
connect: no `duplicate()` subscribe retrying in the background.

```ts
import { localChannels } from '@softistx/redis';
import * as channels from './channels';

const local = localChannels({ channels });

const hears = local.channels.roomChanged.stream('r1');
await local.channels.roomChanged.publish({ roomId: 'r1', text: 'hi' });
await local.close(); // ends every stream and subscription
```

- **Same surface.** `publish`, `subscribe`, `stream(key, options?)` and
  `close()` per channel, typed by the schemas, plus one `close()` for all.
- **Schema both ways.** `publish` throws `RedisError` `INVALID` for a payload
  the schema refuses; the message is then serialised and parsed again before a
  subscriber gets it, so a transform or a stripped key looks as it does with
  Redis, and a handler's error goes to `onError`.
- **One process.** Another process never hears a message, and a message
  nobody is subscribed to is dropped; `publish` resolves with `0`.
- **Local or Redis.** Pick local when one process is all there is (development,
  specs, a single instance); pick Redis as soon as a message must reach another
  process or survive a restart of the reader. Delivery across processes needs
  Redis.
- **After `close()`.** A `stream()` asked for ends at once and a `subscribe`
  rejects with a `CONNECTION` `RedisError`, as on a closed Redis. A channel's own
  `close()` ends its streams, and a later `stream()` starts afresh.
- **No prefix, no `fallback`.** Names are as defined; `fallback: 'local'` has
  nothing to fall back from and is ignored.
- **Choosing at startup.** Pick one scope from the environment, for example
  `const channels = url ? redis.channels : localChannels({ channels }).channels`.
  Call `local.close()` on shutdown, as you would `redis.close()`.
- **Queues too.** [`localQueues`](../queues.md#local-queues-without-redis) is the
  same idea for `defineQueue` definitions, with workers and schedules.

## The name a message actually lands on

```ts
redis.channels.created.name;        // 'myapp:prod:user.created'
```

The prefix reaches Redis, it is not a label: a plain subscriber on
`myapp:prod:user.created` — through the raw client, or in another process —
receives what `redis.channels.created.publish(…)` sends. Without a prefix the
name is the definition's own. The whole layout is on the
[configuration page](configuration.md#the-prefix).

Two channels never hear each other, whatever their schemas have in common,
and a cache may carry the same key as a channel: `redis.cache` and
`redis.channels` are two scopes.

## A listener a process starts and stops

```ts
// src/redis/listeners.ts
import { redis } from './redis';

export async function startListeners() {
	await redis.channels.created.subscribe(async (user) => {
		await sendWelcome(user.email);
	});
	await redis.channels.deleted.subscribe(async ({ id }) => {
		await redis.cache.users.delete(id);
	});
}

// src/index.ts
await startListeners();
process.on('SIGTERM', () => {
	void redis.close();                // closes both, then the client
});
```

Nothing listens to a signal for you. `redis.close()` closes the subscriptions
first and the clients after, in that order: unsubscribing on a closed client
is an error nobody asked for.

In a **test**, the same thing in two lines:

```ts
import { afterAll, expect, test } from 'bun:test';

const redis = await openRedis(defineRedis({ uri, prefix: 'test', channels }));
afterAll(() => redis.close());

test('publishes what the schema describes', async () => {
	const seen: unknown[] = [];
	await redis.channels.created.subscribe((user) => void seen.push(user));
	await redis.channels.created.publish({ id: 'ada', email: 'ada@example.com' });
	// pub/sub is asynchronous: poll, do not assert on the next line.
	await Bun.sleep(50);
	expect(seen).toHaveLength(1);
});
```

## What a refused payload throws

```ts
import { RedisError } from '@softistx/redis';

try {
	await redis.channels.deleted.publish({ id: 42 } as never);
} catch (error) {
	if (error instanceof RedisError && error.code === 'INVALID') {
		// 'This message does not match the schema "myapp:prod:user.deleted" carries: …'
	}
}
```

A payload the schema refuses is a `RedisError`, with the code
`INVALID` and the channel as its `key` — the wiring adds no error of its own. On
the way *in*, a message that does not parse goes to `onError` instead: a
publisher on an older deploy is not the subscriber's crash.

## What the types refuse

```ts
redis.channels.nope;                                // not wired
await redis.channels.created.publish({ id: 'ada' }); // the schema carries a user
await redis.channels.created.subscribe((payload) => {
	payload.admin;                                 // not a field of the schema
});
redis.instances.cache.channels.created;             // that instance wires no channel
```

## The types

```ts
interface BoundChannel<D> {
	readonly definition: D; // frozen, with the prefix in its name
	readonly name: string;
	publish(payload: PayloadOf<D>): Promise<number>;
	subscribe(
		handler: (payload: PayloadOf<D>) => void | Promise<void>,
		options?: SubscribeOptions,
	): Promise<Subscription>;
	stream(
		key: string,
		options?: StreamOptions, // { bufferSize?: number }
	): AsyncGenerator<PayloadOf<D>, undefined, undefined> & AsyncDisposable;
	close(): Promise<void>;
}

/** What a channel carries, read from the schema it was defined with. */
type PayloadOf<D> = D extends ChannelDefinition<infer S> ? z.output<S> : never;

type ChannelScope<Ch> = {
	readonly [K in keyof ChannelsOf<Ch>]: BoundChannel<ChannelsOf<Ch>[K]>;
};
```

`PayloadOf` is what an application names when a handler lives somewhere else:

```ts
import type { PayloadOf } from '@softistx/redis';
import type * as channels from './channels';

export async function sendWelcome(user: PayloadOf<typeof channels.created>) {
	// …
}
```

Next: [caches](caches.md) for the values these events usually invalidate, or
[instances and closing](instances.md) when the channels live on a Redis of
their own.
