---
'@nxgt/s3': minor
---

Add `BoundBucket.slice(params, { start, end }, options?)`, a ranged read that honours `timeoutMs`. It streams exactly bytes `[start, end)` (end exclusive): over a signed `fetch` with an HTTP `Range` header under a deadline, through Bun's `S3File` slice without one. A missing object is `undefined`, an `end` past the object is cut, a `start` at or past it gives an empty stream, and a bad range is a `WRONG_OPTION`. Fixes #339.
