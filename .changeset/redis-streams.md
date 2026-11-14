---
'@softistx/redis': minor
---

Add typed Redis Streams: `defineStream` and `bindStream` give `append` (XADD under a `MAXLEN` cap, with an optional `ttl`), `range` (XRANGE and XREVRANGE with bounds and count), `read` (XREAD, blocking on its own connection), `follow` (replay then tail live, without gap or duplicate), `trim`, `expire`, `length` and `delete`. Entries are checked against a Zod schema on write and on read.
