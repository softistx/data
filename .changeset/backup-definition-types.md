---
'@softistx/mongo-backup': patch
---

A backup now keeps the BSON types of view, validator and index definitions, as it does for documents: an `int64` or a `double` in a view's pipeline, a validator or a `partialFilterExpression` is restored as such, not as an `int32`. The format is unchanged and older backups still restore; the types they lost stay lost, so take a new backup.
