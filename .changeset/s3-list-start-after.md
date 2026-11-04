---
'@nxgt/s3': minor
---

`BoundBucket.list` takes `startAfter` (ListObjectsV2 `start-after`): `bucket.list({ prefix: 'items/', startAfter: 'items/0042' })` returns the keys after that key, on both the Bun path and the signed path used under a `timeoutMs`, so a consumer resuming from a known key no longer needs the raw client outside the deadline.
