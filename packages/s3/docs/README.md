# `@softistx/s3` documentation

S3 on Bun's own `S3Client`. `S3Client` is built into Bun, so this package has
**no dependency at all** — no AWS SDK — and does not run on Node.

| Page | Read it when |
| --- | --- |
| [Buckets](guide/buckets.md) | you are describing a bucket, building its keys, or binding it to credentials |
| [Reading](guide/reads.md) | you want an object's bytes, its text, a streamed read with a byte range (`open`), whether it is there, what the service knows about it, or a page of the bucket — and how to give a read, a listing or a write a deadline (`timeoutMs`) |
| [Writing](guide/writes.md) | you are storing an object, choosing what a write says about it, handling a refusal, or deleting an object (`put` and `delete` take a deadline) |
| [Presigned URLs](guide/presigned-urls.md) | a browser or another service should read or write an object directly, without your credentials — and a presigned POST, when the service must hold the upload to a size and a type |
| [Testing](guide/testing.md) | your suite needs a real S3 API: `@softistx/s3/testing` starts SeaweedFS, creates buckets and empties them between tests |
| [Troubleshooting](troubleshooting.md) | a call threw, an upload was refused, the bucket cannot be reached (`isBucketUnavailable`), or a signed URL did not do what you expected |
| [Roadmap](roadmap.md) | you want to know what is coming, and what has been ruled out |

The [README](../README.md) is the short version: install, one example per
area, and the traps in one line each.
