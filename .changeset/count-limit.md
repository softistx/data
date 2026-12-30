---
'@softistx/mongo': minor
---

`count` takes a `limit`, on a collection and on a scoped one:
`count(filter, { limit: 100 })` stops at 100 matches, enough for a "99+"
badge. It is a whole number of at least 1, otherwise a `RangeError`; without
it every match is counted. New type: `CountOptions`.
