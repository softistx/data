---
'@softistx/redis': minor
---

Add `defineUniqueCounter` and `bindUniqueCounter`: approximate distinct counts on a Redis HyperLogLog, with `add` (PFADD), `count` over one or several keys (PFCOUNT), `merge` (PFMERGE) and `delete`, keys built from a name and a typed function, and an optional ttl set atomically with each write. Bound by hand, like quotas. Fixes #397.
