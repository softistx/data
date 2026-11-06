---
'@softistx/s3': minor
---

Add a streamed `put`: `put(params, stream, { size })` takes a `ReadableStream` or an `AsyncIterable` of bytes and sends it as it is read, never held in memory, and a call's own `timeoutMs` is an idle deadline for it (each wait for a chunk or for the service's answer; a slow transfer that keeps moving is never cut, a stall is `TIMEOUT`); the bucket's default `timeoutMs` does not apply to a streamed put. `size` is checked against the bucket's `maxSize` before anything is sent (`TOO_LARGE`), so a bucket with a `maxSize` now takes a stream; the bytes actually sent are counted, and a stream that ends short or runs long aborts the upload with the new `S3Error` code `SIZE_MISMATCH`, storing nothing; a source that throws or gives non-bytes is the new code `SOURCE_FAILED`, with its error as `cause`. A `size` on a body that knows its own length, or an `AsyncIterable` without a `size`, is `WRONG_OPTION`. New types `StreamOptions` and `StreamBody`.
