---
'@softistx/s3': minor
---

`@softistx/s3/testing`: `startTestS3` takes `startTimeoutMs` (how long a
server has to take its first write, default 90 000) and `attempts` (default
1; each one a new server on newly picked ports, the failed one stopped first).

A server not ready in time now fails with `S3Error` `TIMEOUT`, `createBucket
on "health": … did not take a write in 90000ms`, where it threw a plain
`Error` reading `did not serve S3 … in 90s`. A `createBucket` with a
`timeoutMs` that runs out now always reports the whole deadline and the
server's log.
