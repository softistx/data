---
'@softistx/backup': minor
'@softistx/mongo-backup': minor
---

`s3Repository` works on a versioned bucket with Object Lock and credentials
that cannot delete. `appendOnly: true` lets `create` run with no delete right
(its lock is overwritten as expired when it may not be removed), and `prune`
then only hides. With `history`, a bound backup lists what was removed or
written over (`listHidden`) and writes it back (`unhide`), from whichever kept
versions its manifest names. Where the store keeps several manifests that differ,
signed or not, `unhide` chooses none (`AMBIGUOUS`): `manifests` does.

`BoundBackup` gains two methods, `listHidden` and `unhide`: code that
implements the type itself has to add them. `BackupError` gains the code
`AMBIGUOUS`, `versions` and `overriddenLocks`. `Repository` gains the optional `appendOnly` and
`history`. A `LOCKED` message now reads `another create, prune, hold or unhide
has the lock`. Nothing else changes without the two options.

Tried on MinIO; not confirmed on AWS S3 or Backblaze B2.

`@softistx/mongo-backup` now asks for `@softistx/backup` 0.8 as its peer, and
so takes a minor with it. Nothing in its own API changed.
