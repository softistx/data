# Streams

An append-only log per room, job or document: entries are added at the end
under a cap, read back by range, replayed from any point and followed live.
It is a Redis Stream (`XADD`, `XRANGE`, `XREAD`), with each entry a value
checked against a Zod schema, on write and again on read.

Unlike a [channel](channels.md), nothing is lost when nobody listens: a reader
that arrives late, or reconnects, starts `after` the last id it saw.

## The smallest thing that works

```ts
import { z } from 'zod';
import { bindStream, defineStream } from '@softistx/redis';

export const roomLog = defineStream({
	name: 'rooms.log',
	schema: z.object({ user: z.string(), text: z.string() }),
	key: (p: { room: string }) => p.room,
	maxLen: 10_000, // every append trims to the newest 10 000
	ttl: '7d',      // optional; renewed by every append
});

const log = bindStream(client, roomLog); // a Bun RedisClient

const id = await log.append({ room: 'a' }, { user: 'u1', text: 'hi' });

// Replay, then follow, with no gap and no duplicate:
const stop = new AbortController();
for await (const entry of log.follow({ room: 'a' }, { after: '0', signal: stop.signal })) {
	console.log(entry.id, entry.data.text);
}
```

## The operations

| Call | Redis | Gives | Does |
| --- | --- | --- | --- |
| `append(params, entry)` | `XADD` (`MAXLEN`) | the entry's id | Validates, adds, trims to `maxLen`, and sets the expiry when the definition has a `ttl`, in one server-side script |
| `range(params, { from, to, count, reverse })` | `XRANGE` / `XREVRANGE` | `{ id, data }[]` | Entries between two bounds; `[]` for a missing stream |
| `read(params, { after, count, block })` | `XREAD` | `{ id, data }[]` | Entries after an id; with `block`, waits for some, then gives `[]` on timeout |
| `follow(params, { after, count, signal })` | `XREAD BLOCK` | an async iterator | Every entry after an id, then each new one |
| `trim(params, { maxLen \| minId })` | `XTRIM` | entries removed | Trims by length (default: the definition's `maxLen`) or by id |
| `expire(params, ttl)` | `PEXPIRE` | `true` when the stream exists | Sets the deadline from now |
| `length(params)` | `XLEN` | a number | |
| `delete(params)` | `DEL` | `true` when something was there | |
| `keyFor(params)` | | the stored key | `<name>:<key(params)>` |

## Range bounds

`from` is the lower bound and `to` the upper one, whichever way you read.
Each is an entry id, `'-'` / `'+'` for the ends (the defaults), or an id with
a leading `(` to exclude it:

```ts
await log.range({ room: 'a' }, { from: lastSeenId, count: 50 });          // oldest first
await log.range({ room: 'a' }, { from: `(${lastSeenId}` });               // strictly after
await log.range({ room: 'a' }, { count: 20, reverse: true });             // the newest 20
```

## Reading and following

`read` needs `after`: `'0'` for the start, an id to continue, or `'$'` for
"only what is appended from now", which only makes sense with `block`:

```ts
let after = '0';
for (;;) {
	const entries = await log.read({ room: 'a' }, { after, block: '10s', count: 100 });
	for (const entry of entries) {
		handle(entry.data);
		after = entry.id; // the next call starts after it: no duplicate
	}
}
```

A blocked `XREAD` occupies its connection, so `read` with `block` and `follow`
each wait on a **duplicate** of the client and close it when done; the client
you passed stays free for other commands. `follow` keeps one such connection
for its whole life, waits in slices of five seconds, and ends when `signal`
aborts (the pending wait is dropped at once) or when you leave the loop.
`follow({ after: '$' })` resolves `$` to the stream's last id once, so what is
appended between two round trips is not skipped.

## Keys, cap and expiry

The key is `<name>:<key(params)>`. No instance prefix is added (streams are
bound by hand, like quotas): put it in `name`.

- `maxLen` trims on every `append`, exactly. `approximate: true` uses `~`:
  cheaper, but the stream may hold a few more than `maxLen`.
- `ttl` is renewed by each `append`. Without it a stream never expires; call
  `expire` when its lifetime is decided later (a job that finished).
- Entries are stored as one field, `d`, holding the JSON of the value. Do not
  write other fields to a stream this package reads.

## Notes

- Calls take no `timeoutMs`: they wait as long as the client does.
- A stored entry that no longer matches the schema (after a schema change)
  makes `range`, `read` and `follow` throw `RedisError` `INVALID`; a `follow`
  stops at it. Make schema changes additive, or read with a lenient schema.
- Entry ids are `<ms>-<seq>` and ordered; `'0'` is "before everything".
- One consumer group per stream (`XGROUP`, `XACK`) is not covered: this is a
  log for tailing, not a work queue. Use a [queue](queues.md) for work.

## Troubleshooting

See [troubleshooting](../troubleshooting.md#streams).
