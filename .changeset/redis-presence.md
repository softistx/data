---
'@softistx/redis': minor
---

Add `definePresence`: the members of a key, each with its own ttl and data.
`redis.presence.<name>` has `join`, `refresh`, `leave` and `list` (lapsed members
are pruned atomically), each one Lua script on a sorted set and a hash in one
hash slot, under the instance's prefix. `localPresence({ presence })` is the
same API in-process, for a test or a deployment without Redis. The
"nothing wired" refusal now also names presence.
