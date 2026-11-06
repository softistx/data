---
"@softistx/s3": minor
---

Add `open(params, { range?, timeoutMs })`, a streamed read: the body arrives chunk by chunk with `size`, `contentLength` (both `number | undefined`), `contentType`, `contentEncoding`, `contentDisposition`, `cacheControl`, `eTag`, `lastModified` and `contentRange`, or `undefined` for a missing object. `range` takes `{ start, end? }` (end exclusive) or `{ suffix }` with 206 semantics; a range starting at or past the end throws the new `S3Error` code `RANGE_NOT_SATISFIABLE` (with `error.objectSize`, set only when the service gave the size). The bytes come back as stored (no gzip decoding). The deadline covers the time to the response headers only, and cancelling the stream aborts the request.
