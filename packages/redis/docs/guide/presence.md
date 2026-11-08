# Presence

Who is at something right now: the viewers of a document, the users in a room,
the editors of a page. Each member expires on its own unless it keeps
refreshing, and carries a small piece of data. A ttl on a whole cache key
cannot say that; a presence set can.

## The smallest thing that works

```ts
// presence.ts
import { definePresence } from '@softistx/redis';
import { z } from 'zod';

export const viewers = definePresence({
	name: 'viewers',
	key: (p: { contentId: string }) => p.contentId,
	ttl: '30s',
	schema: z.object({ name: z.string() }),
});
```

```ts
import { defineRedis, openRedis } from '@softistx/redis';
import * as presence from './presence';

const redis = await openRedis(
	defineRedis({ uri: process.env.REDIS_URL!, prefix: 'myapp:prod', presence }),
);

const { contentId } = { contentId: 'c1' };
await redis.presence.viewers.join({ contentId }, 'u1', { name: 'Ada' });
await redis.presence.viewers.list({ contentId });
// [{ member: 'u1', data: { name: 'Ada' }, expiresAt: 1767225600000 }]
```

## The operations

| Call | Gives | Does |
| --- | --- | --- |
| `join(params, member, data, { ttl? })` | `{ changed }` | adds the member or replaces its data, and restarts its ttl (the definition's, or `ttl` for this call). `changed` is `true` when the member was new or its data differs |
| `refresh(params, member)` | `boolean` | restarts the member's ttl with the definition's. `false` when it lapsed or never joined: `join` again |
| `leave(params, member)` | `{ changed }` | removes the member. `changed` is `false` when it was not there |
| `list(params)` | `{ member, data, expiresAt }[]` | the members that have not lapsed, oldest expiry first. `expiresAt` is epoch milliseconds |

`ttl` is a `Duration`: milliseconds, or a string such as `'30s'`, `'5m'`. It must
be at least 1 ms. `member` is a non-empty string. `data` is checked against the
schema on the way in; a stored value that no longer matches it is left out of
`list`.

A heartbeat is a `refresh` a little more often than the ttl (every third of it
is a good default); when it answers `false`, call `join` again.

## What it writes

Two keys per `<prefix>:<name>:<key>`, with that base as their hash tag, so they
share a hash slot (Redis Cluster safe):

- `{<base>}:z`, a sorted set: member, scored by its expiry in epoch ms;
- `{<base>}:h`, a hash: member, its data as JSON.

Every operation is one Lua script that first removes the members whose expiry
has passed (from both keys), then does its work, then moves both keys' own
expiry to the latest member's, so an empty or abandoned set leaves nothing in
Redis. The clock is the server's (`TIME`), not the callers'.

## Without Redis

```ts
import { localPresence } from '@softistx/redis';
import * as presence from './presence';

const local = localPresence({ presence });
await local.presence.viewers.join({ contentId: 'c1' }, 'u1', { name: 'Ada' });
await local.close(); // forgets every member
```

Same surface and same checks; members live in this process only.

## Binding by hand

`bindPresence(client, viewers)` binds one definition to a client, with no
prefix, as `bindCache` does.
