---
'@softistx/backup': minor
---

`s3Repository` works on a versioned bucket with Object Lock and credentials
that cannot delete. `appendOnly: true` lets `create` run with no delete right
(its lock is overwritten as expired when it may not be removed), and `prune`
then only hides. `history` gives the two new calls of a bound backup:
`listHidden` lists what was removed and `unhide` writes it back. `Repository`
gains the optional `appendOnly` and `history`. Nothing changes without them.
Tried on MinIO; not confirmed on AWS S3 or Backblaze B2.
