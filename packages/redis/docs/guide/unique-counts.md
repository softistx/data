# Unique counts

How many distinct users visited today, how many distinct clients called this
hour. A Redis HyperLogLog answers in about 12 KB per key whatever the number
of items, with a standard error of 0.81 %. It cannot list the items or remove
one: it only counts.

## The smallest thing that works

```ts
import { bindUniqueCounter, defineUniqueCounter } from '@softistx/redis';

export const dailyUsers = defineUniqueCounter({
	name: 'uniques.users',
	key: (p: { day: string }) => p.day,
	ttl: '40d',
});

const users = bindUniqueCounter(client, dailyUsers); // a Bun RedisClient

await users.add({ day: '2026-01-01' }, 'user-1', 'user-2');
await users.count({ day: '2026-01-01' }); // 2
```

## The operations

| Call | Redis | Gives | Does |
| --- | --- | --- | --- |
| `add(params, ...items)` | `PFADD` | `true` when the estimate changed | Adds the items; sets the key's expiry in the same script |
| `count(...params)` | `PFCOUNT` | the estimate | One key, or the distinct items over several, counted as if merged; stores nothing |
| `merge(destination, ...sources)` | `PFMERGE` | the new estimate | Merges the sources into the destination, which keeps what it held; sources are untouched |
| `delete(params)` | `DEL` | `true` when a key was there | Forgets a key |
| `keyFor(params)` | | the stored key | `<name>:<key(params)>` |

A week from seven days:

```ts
await users.merge({ day: 'week-1' }, { day: '2026-01-01' }, { day: '2026-01-02' } /* ... */);
await users.count({ day: 'week-1' });
```

## Keys and expiry

The key is `<name>:<key(params)>`. No instance prefix is added (these are bound
by hand, like quotas): put it in `name`. With `ttl` (milliseconds, or `'30s'`,
`'2h'`, `'7d'`), every `add` and `merge` sets the destination's expiry from now,
in the same server-side script as the write. Without it a key never expires.
`count` never touches an expiry.

## Notes

- Calls take no `timeoutMs`: they wait as long as the client does.
- Items are non-empty strings; a long list is sent in chunks of 1000.
- `add(params)` with no item creates an empty key (and gives it a ttl).
- The count is an estimate. Do not use it where an exact number is needed.
- `PFCOUNT` and `PFMERGE` over several keys need them in one hash slot on a
  Redis Cluster.

## Troubleshooting

See [troubleshooting](../troubleshooting.md#unique-counts).
