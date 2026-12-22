---
"@softistx/mongo": patch
---

`aggregate()` on a session-bound collection (`withSession`, a transaction) now
runs in that session, so it sees the transaction's own writes. Before, it read
outside the transaction unless `{ session }` was passed. A `session` given in
the call still wins, and `raw.aggregate` is unchanged. A `$out` or `$merge`
pipeline on a collection bound to a transaction is now refused by MongoDB; run
it on the unbound collection.
