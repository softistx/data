# Roadmap

Where `@softistx/s3` is going. A direction, not a commitment: the version an item
shipped in is the only number on this page.

## Now

- **Streamed read** — `open(params, { range?, timeoutMs })` hands back the
  body as a stream with its size, type, ETag, modification date and
  `Content-Range`, a deadline that covers the headers only, and a typed
  refusal for an unsatisfiable range. Streamed writes follow separately.

## Next

_Nothing queued._

## Later

- **Copy and move** — once Bun's own `S3Client` has them. Until then
  `store.client` is where they live.
- **A caller's `signal`** — an `AbortSignal` of the caller's own, beside or
  instead of `timeoutMs`.

## Not planned

- **Running on Node** — the client is Bun's own `S3Client`, which is why this
  package installs no AWS SDK at all. There is nothing to swap for Node, and a
  build for it is not coming: it needs Bun 1.4 or later.
- **Multipart upload** — a body goes out in one `put`. For anything bigger,
  `store.file(params)` hands back Bun's own file handle and its `writer()`.
- **Bucket administration** — creating, deleting or configuring a bucket is
  not this package's, and Bun's client has no `createBucket` either.
- **Retries or a cache of its own** — Bun's client already retries (three
  attempts by default, and `retry` is passed through on `bindBucket`), and a
  failed request comes back with S3's own error, as `S3Error`.
- **Upload tuning on a `put`** — a `put` is a single PUT: measured against a
  12 MiB body, `partSize` changes nothing, right down to the ETag carrying no
  `-<parts>` suffix. `PutOptions` describes the object, not the transfer.
- **An option that says where a write goes** — `bucket`, `endpoint`, `region`
  and the credentials belong to the bound bucket, and are refused by the types
  and again at run time. Measured: passing them through let a bag store the
  object in a different bucket and report success, and redirected a signed URL
  the same way.

## Shipped

- **A streamed `put` with a declared size** — `put(params, stream, { size })`
  sends a `ReadableStream` or an `AsyncIterable` as it is read, never held
  whole, under a deadline or not. `size` is checked against `maxSize` before
  sending and against the bytes actually sent (`SIZE_MISMATCH`, `SOURCE_FAILED`, nothing
  stored on a short or long body) — next release.
- **A public origin for presigned URLs** — `bindBucket(…, { publicEndpoint })`
  signs `presignGet`, `presignPut` and `presignPost` for the origin browsers
  reach, while every other call keeps using `endpoint`, so a server behind a
  proxy needs no second bound bucket — 0.9.0.
- **`isBucketUnavailable(error)`** — tells a failure that means the bucket
  cannot be used (network codes, `TIMEOUT`, deployment-level S3 codes) from the
  caller's own refusals, so a route can answer 503 — 0.7.0.
- **`parseKey` on `defineBucket`** — the way back from a stored object key to
  the params it was built from, `undefined` for a key that is not the bucket's,
  so a key from `list` maps back to its params without parsing it by hand —
  0.7.0.
- **A deadline on the test S3 server's `reset` and `createBucket`** —
  `@softistx/s3/testing` takes `timeoutMs` on both, so a stuck server fails a test
  hook with `S3Error` `TIMEOUT` that names the bucket — 0.8.0.
- **A deadline on `put` and `list`** — `timeoutMs` on both, and the bucket's
  default now bounds them too: no answer in time rejects with `S3Error`
  `TIMEOUT` and aborts the request. A listing signs its own ListObjectsV2 GET
  and a put goes over `fetch` on a URL Bun signs; under a deadline a stream is
  read into memory first, and the deadline covers a whole upload — 0.6.0.
- **A download with a filename** — `presignGet(params, { contentDisposition })`
  signs `response-content-disposition`, so a link saves the object under a
  name you choose; `presignPost` can pin a `Content-Disposition` field in its
  policy. `put`'s `contentDisposition` is now held to one printable header
  value too — 0.5.0.
- **A deadline on the calls that wait on the service** — `timeoutMs` on
  `stat`, `exists`, `bytes`, `text` and `delete`, or as the bucket's default on
  `bindBucket`: no answer in time rejects with `S3Error` `TIMEOUT` and aborts
  the request, which Bun's own calls (360 s) cannot do — 0.5.0.
- **`@softistx/s3/testing`** — `startTestS3()` starts a real S3 API (SeaweedFS) on
  free ports for a suite, with `createBucket`, `reset` and `stop`, and the
  options `bindBucket` takes. The binary is checked against a pinned SHA-256
  before it runs. See the [testing guide](guide/testing.md) — 0.5.0.
- **Uploads the service holds to a size and a type** — `presignPost` signs an
  S3 POST policy, the form a browser posts straight to the bucket: the key
  fixed, the size held to a `content-length-range` that defaults to the
  bucket's `maxSize`, and the content type fixed or held to a prefix. The
  **service** refuses an upload that breaks it, which a presigned PUT cannot
  do. With it, every refusal reports a value by its **shape** — `another
  string`, `a number above that`, `the type given` — and never quotes it, since
  it can come off a request body; and every refusal names the call and the
  bucket it was on, such as `put on "avatars"` — 0.4.0.
- **An option's own value is refused before anything is sent or signed** —
  `code: 'WRONG_OPTION'` for an `acl` or a `storageClass` a write names, for
  an `acl` on a presigned URL, and for an `expiresIn` outside the seven days
  S3 itself allows. Every refusal of a write or a signed URL is one class with
  a code to switch on, rather than an `S3Error` for the content type and the
  size and the client's own `TypeError` for the rest — 0.3.0.
- **Documentation that travels with the package** — a guide page for the
  bucket definition, writes, reads and presigned URLs, a troubleshooting page
  whose headings are the exact error text, and this roadmap, installed in
  `docs/` rather than left on GitHub — 0.2.1.
- **What a write may say about the object** — `contentDisposition`,
  `contentEncoding`, `acl` and `storageClass` on `put`, with Bun's own names;
  an option naming another bucket, endpoint, region or credential is refused,
  on `put` and on both `presign` calls — 0.2.0.
- **First release** — `defineBucket` naming the bucket, the key-building
  function, the content types it accepts and the biggest body it takes, and
  `bindBucket` giving `put`, `bytes`, `text`, `exists`, `stat`, `delete`, a
  cursor `list` and `presignGet` / `presignPut`; the content type and the size
  are checked before the request goes out, and its one error is `S3Error` —
  0.1.0.

Everything released is in [`CHANGELOG.md`](https://github.com/softistx/nxgt-data/blob/develop/packages/s3/CHANGELOG.md) — it is not in
the published package, only in the repository.
