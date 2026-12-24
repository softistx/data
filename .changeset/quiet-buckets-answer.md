---
'@softistx/backup': minor
---

`checkS3Bucket(target, { prefix, signal })` asks a bucket whether it is set up
for append-only backups: write, read and list under the prefix, versioning,
default Object Lock retention, and whether deleting a version is refused. Each
point has a closed answer, and a wrong key, a missing bucket and an
unreachable endpoint are told apart.
