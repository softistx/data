# Reading

Getting an object back — its bytes, its text, whether it is there, what the
service knows about it — and walking a bucket page by page.

## The smallest thing that works

```ts
import { bindBucket, defineBucket } from '@softistx/s3';

const reports = defineBucket({
	bucket: 'reports',
	key: (id: string) => `${id}.csv`,
	contentType: 'text/csv',
});

const store = bindBucket(reports);

const csv = await store.text('q1'); // string, or undefined
if (csv === undefined) throw new Error('no such report'); // nothing stored
```

Describing and binding a bucket is [Buckets](buckets.md).

## The signatures

```ts
import type { S3File, S3Stats } from 'bun';

interface CallOptions {
	timeoutMs?: number | undefined;
}

interface ByteRange {
	start: number; // first byte read
	end: number; // first byte NOT read
}

bytes(params: P, options?: CallOptions): Promise<Uint8Array | undefined>;
slice(
	params: P,
	range: ByteRange,
	options?: CallOptions,
): Promise<ReadableStream<Uint8Array> | undefined>;
text(params: P, options?: CallOptions): Promise<string | undefined>;
stat(params: P, options?: CallOptions): Promise<S3Stats | undefined>;
exists(params: P, options?: CallOptions): Promise<boolean>;
file(params: P): S3File;

list(
	options?: {
		prefix?: string;
		limit?: number;
		cursor?: string | null;
		startAfter?: string;
	} & CallOptions,
): Promise<ObjectPage>;

interface ObjectPage {
	items: StoredObject[];
	nextCursor: string | null;
}

interface StoredObject {
	key: string;
	size: number | undefined;
	lastModified: Date | undefined;
	eTag: string | undefined;
}
```

## A byte range with `slice`

```ts
// bytes 100..199: 100 bytes. `end` is exclusive, like Blob.slice.
const part = await store.slice('big', { start: 100, end: 200 }, { timeoutMs: 5000 });
if (part === undefined) throw new Error('no such object');
const bytes = new Uint8Array(await new Response(part).arrayBuffer());
```

- **`end` is exclusive**: the stream holds exactly bytes `[start, end)`.
  `start` and `end` are whole numbers with `0 <= start <= end`, else a
  `WRONG_OPTION` before anything is sent.
- **Past the end**: an `end` beyond the object is cut at the object's last
  byte; a `start` at or past its end gives an **empty stream**, as does
  `start === end`. It never throws for that.
- **A missing object** is `undefined`, as for `bytes`.
- **With a deadline** (`timeoutMs`, or the bucket's) it goes over `fetch` on a
  signed URL with an HTTP `Range` header, and a stalled service rejects with
  `TIMEOUT` (`slice on "reports": no answer in 5000ms`). The range is read
  **into memory** inside the deadline and the stream replays it, so keep
  ranges modest. Without a deadline it is Bun's `file.slice(start, end)`,
  streamed as it arrives.

## `undefined` means "no such object", and nothing else

```ts
await store.bytes('nobody'); // undefined
await store.slice('nobody', { start: 0, end: 10 }); // undefined
await store.text('nobody');  // undefined
await store.stat('nobody');  // undefined
await store.exists('nobody'); // false
```

Each read goes straight at the object and turns S3's own `NoSuchKey` into
`undefined`: one round trip, and no window in which an object deleted between
a check and a read turns a promised `undefined` into a throw. **Every other
failure comes back as the error it is** — a wrong secret, a refused request,
a service that is down. A missing object and a missing permission must not
read the same way.

```ts
const wrong = bindBucket(reports, { secretAccessKey: 'wrong-secret' });
await wrong.text('q1'); // throws Bun's own S3Error, not undefined
```

## What the service knows

```ts
const found = await store.stat('q1');
if (found) {
	found.size;         // bytes
	found.type;         // 'text/csv'
	found.lastModified;
	found.etag;         // note: lower case — that is Bun's field
}
```

`stat` is Bun's own `S3Stats`, which this package does not re-export; import
it from `bun` where you need to name it. A listing's `StoredObject` says
`eTag`, because that is what S3 calls it there.

## Deadlines

```ts
import { S3Error } from '@softistx/s3';

try {
	await store.stat('q1', { timeoutMs: 5000 });
} catch (error) {
	if (error instanceof S3Error && error.code === 'TIMEOUT') {
		// stat on "reports": no answer in 5000ms
	}
	throw error;
}
```

`stat`, `exists`, `bytes`, `slice`, `text`, `delete`, `list` and `put` take
`{ timeoutMs }`: whole milliseconds, 1 or more. No answer in time rejects with an `S3Error` coded
`TIMEOUT`, and the request is aborted. Bind a default for the whole bucket
with `bindBucket(definition, { ...credentials, timeoutMs })`; a call's own
value wins. A bad per-call value is a `WRONG_OPTION`, before anything is sent;
a bad default on `bindBucket` is a bare `TypeError`, since it is wiring.

Why it is not just Bun's call: measured on Bun 1.4.3, Bun's S3 calls ignore an
`AbortSignal`, and its own limit is 360 s. So a call that has a deadline signs
a URL with Bun's client and sends it with `fetch`, which does abort — the
socket is closed. A call without one is Bun's, unchanged. The results are the
same either way: `undefined` or `false` for a missing object, the same
`S3Stats` fields, and a service failure comes back as Bun's own `Error`
(named `S3Error` too, but not this package's class) with S3's `code` (for a
`stat` or `exists`, `UnknownError`, as Bun's own HEAD does). A refused or
dropped connection, even in the middle of the body, is the same Bun error
given without a deadline (`ConnectionRefused` or `ConnectionClosed`,
`DNSResolveFailed` for a host that does not resolve, `path` the key; any other
failure nobody mapped is reported as `ConnectionClosed`) and never carries the
signed URL. The deadline path does not retry; Bun's client does, per `retry`. A redirect is
followed on both paths, to whatever `location` the service names: the deadline
path sends a plain request there, without the signed query, and Bun's sends no
`Authorization` either.
`TIMEOUT` is raised **after** the request was sent.

### `list` and `put` under a deadline

`list({ prefix, limit, cursor, startAfter, timeoutMs })` rejects with `list on "reports":
no answer in 5000ms`. Bun cannot presign a bucket-level request, so the
listing signs its own ListObjectsV2 GET (SigV4, in the query, with the
credentials Bun's signer holds) and sends it with `fetch`; the XML answer is
read into the same `ObjectPage`, field for field, as Bun's `list` gives
(measured against SeaweedFS on a prefix with a space, a `+`, a `/` and a
non-ASCII letter, and across pages).

`put(params, body, { type, timeoutMs })` goes over `fetch` on a URL Bun signs
for a PUT, with `acl` and `storageClass` signed into it and the type,
`contentDisposition` and `contentEncoding` sent as plain headers (SeaweedFS
4.47 stores them although they are not signed). Every guard (`type`, `maxSize`,
the options) still answers before anything is sent.

- **The deadline covers the whole upload.** A bucket default sized for reads
  can cut a large `put`: give it its own `timeoutMs`. A timed-out `put` was
  sent, and the object may be stored all the same.
- **A body that is not bytes is read into memory**, inside the deadline: a
  string, an `ArrayBuffer`, a typed array and a `Blob` of known size go as
  they are; a stream, a `Response` or an `S3File` is read whole first, since
  S3 refuses a chunked PUT. A bucket with `maxSize` refuses those before. A
  stream given a `size` is the exception: it is
  [streamed](writes.md#streaming-a-body-with-a-declared-size), not read whole.
- **A put under a deadline is one PUT.** The bucket's `retry` does not apply
  (the deadline path sends one `fetch`), there is no multipart, and S3's 5 GiB
  ceiling on a single PUT holds.

## Big bodies, and everything else

```ts
const stream = store.file('q1').stream();
const head = await store.file('q1').slice(0, 1024).text();
```

`file(params)` is Bun's lazy `S3File`, keyed by the definition. Use it to
stream a body rather than hold it in memory, and to reach anything this
package does not wrap.

## Listing a bucket

```ts
let cursor: string | null = null;

do {
	const page = await store.list({ prefix: 'q1/', limit: 100, cursor });
	for (const object of page.items) console.log(object.key, object.size);
	cursor = page.nextCursor;
} while (cursor !== null);
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `prefix` | `string` | the whole bucket | only keys that start with it |
| `limit` | `number` | the service's | the **maximum** number of objects in a page, not a promise |
| `cursor` | `string \| null` | `null` | the `nextCursor` of the previous page |

`ObjectPage` is the same shape as the `CursorPage` of `@softistx/drizzle` and
`@softistx/mongo`, so a caller pages the same way everywhere. S3's
`continuationToken` is what `nextCursor` carries, and it is `null` on the
last page.

Page **until `nextCursor` is `null`**, never until a page is short: a listing
is eventually consistent on some services, and a page may come back with
fewer items than `limit` while there is still more to read. A prefix with
nothing under it gives an empty page rather than nothing:

```ts
await store.list({ prefix: 'nothing-here/' }); // { items: [], nextCursor: null }
```

`startAfter` lists only the keys after a key you already know (ListObjectsV2
`start-after`), for example to resume a sweep after the last key handled. It
goes through the same paths as the rest, so a `timeoutMs` bounds it too, and
`nextCursor` pages on from there:

```ts
const page = await store.list({
	prefix: 'items/',
	startAfter: 'items/0042',
	timeoutMs: 5000,
});
```

`list` is the bucket's, not an object's, so it takes no key parameters — and
it does not count: S3 does not say how many objects there are, so there is no
`total` and no page number.

## A real one: a download route

```ts
import { Hono } from 'hono';
import { bindBucket, defineBucket } from '@softistx/s3';

const reports = defineBucket({
	bucket: 'reports',
	key: (id: string) => `${id}.csv`,
	contentType: 'text/csv',
});

const store = bindBucket(reports);
const app = new Hono();

app.get('/reports/:id', async (c) => {
	const id = c.req.param('id');
	const found = await store.stat(id);
	if (!found) return c.json({ error: 'No such report' }, 404);

	return new Response(store.file(id).stream(), {
		headers: {
			'content-type': found.type,
			'content-length': String(found.size),
			'content-disposition': `attachment; filename="${id}.csv"`,
		},
	});
});

app.get('/reports', async (c) => {
	const page = await store.list({
		limit: 50,
		cursor: c.req.query('cursor') ?? null,
	});
	return c.json(page);
});
```

`stat` is a HEAD, so this costs one round trip before the body is streamed —
and it is what turns a missing object into a 404 rather than a broken stream.

## Next

- [Writing](writes.md) — `put`, its options and the guards.
- [Presigned URLs](presigned-urls.md) — handing the download to the client
  instead of streaming it through your server.
- [Troubleshooting](../troubleshooting.md) — a read that threw instead of
  answering `undefined`.
