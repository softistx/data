# Buckets

Describing a bucket once — which bucket, how a key is built, and what this
application is willing to put there — then binding that description to
credentials.

## The smallest thing that works

```ts
import { bindBucket, defineBucket } from '@softistx/s3';

export const avatars = defineBucket({
	bucket: 'avatars',
	key: (p: { userId: string }) => `${p.userId}.png`,
	contentType: ['image/png', 'image/jpeg'],
	maxSize: 2 * 1024 * 1024, // bytes
});

const store = bindBucket(avatars, {
	endpoint: process.env.S3_ENDPOINT,
	accessKeyId: process.env.S3_KEY,
	secretAccessKey: process.env.S3_SECRET,
});

store.keyFor({ userId: 'u1' }); // 'u1.png'
```

`defineBucket` talks to nothing, so the definition is what a server, a worker
and a test import; `bindBucket` is the half that needs credentials.
`S3Client` is built into Bun, which is why there is no SDK in `bun add` — and
why this package does not run on Node.

## The signatures

```ts
import type { S3Client, S3File, S3Options, S3Stats } from 'bun';

interface BucketDefinition<P> {
	readonly bucket: string;
	readonly key: (params: P) => string;
	readonly contentType?: string | readonly string[] | undefined;
	readonly maxSize?: number;
}

/**
 * Bun's `S3Options` without `bucket`, plus a default deadline and the origin
 * browsers reach the service at.
 */
type BindOptions = Omit<S3Options, 'bucket'> &
	CallOptions & {
		publicEndpoint?: string | undefined;
	};

interface CallOptions {
	timeoutMs?: number | undefined;
}

function defineBucket<P>(definition: BucketDefinition<P>): BucketDefinition<P>;

function bindBucket<P>(
	definition: BucketDefinition<P>,
	options?: BindOptions,
): BoundBucket<P>;

interface BoundBucket<P> {
	readonly client: S3Client;
	keyFor(params: P): string;
	parseKey(key: string): P | undefined;
	file(params: P): S3File;
	put(params: P, body: PutBody, options?: PutOptions): Promise<void>;
	bytes(params: P, options?: CallOptions): Promise<Uint8Array | undefined>;
	text(params: P, options?: CallOptions): Promise<string | undefined>;
	exists(params: P, options?: CallOptions): Promise<boolean>;
	stat(params: P, options?: CallOptions): Promise<S3Stats | undefined>;
	delete(params: P, options?: CallOptions): Promise<void>;
	list(options?: {
		prefix?: string;
		limit?: number;
		cursor?: string | null;
		startAfter?: string;
	}): Promise<ObjectPage>;
	presignGet(params: P, options?: PresignGetOptions): string;
	presignPut(params: P, options?: PresignOptions): string;
	presignPost(params: P, options?: PresignPostOptions): PresignedPost;
}
```

## The definition

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `bucket` | `string` | required | the bucket's name on the service |
| `key` | `(params: P) => string` | required | the object's key, from whatever identifies it |
| `parseKey` | `(key: string) => P \| undefined` | none | the inverse of `key`: the params a stored key was built from, `undefined` when it is not one of this bucket's. Optional; `BoundBucket.parseKey` needs it |
| `contentType` | `string \| readonly string[]` | anything goes | the content types this bucket accepts; a write of anything else is refused **before it is sent**. A single type is also `presignPost`'s default `type` |
| `maxSize` | `number` | anything goes | the biggest body, in **bytes**, refused before it is sent. Also `presignPost`'s default `maxSize`, and its ceiling |

The key is a **function**, not a template, so nothing is spelled by hand at a
call site and a renamed parameter is a compile error. `P` is whatever that
function takes:

```ts
const uploads = defineBucket({
	bucket: 'uploads',
	key: (p: { folder: string; name: string }) => `${p.folder}/${p.name}`,
});

bindBucket(uploads).keyFor({ folder: 'a', name: 'b.txt' }); // 'a/b.txt'
```

`keyFor` exists so a caller that needs the string gets *the* string. Building
one by hand somewhere else is how a bucket ends up with two spellings of the
same object.

A caller that stored the key (a database column) and later needs to `stat`,
`delete` or `presignGet` it goes back to the params with `parseKey`, written
beside `key` so the two cannot drift apart:

```ts
const items = defineBucket({
	bucket: 'files',
	key: (p: { id: string }) => `items/${p.id}`,
	parseKey: (key) => {
		const id = /^items\/([0-9a-f-]+)$/.exec(key)?.[1];
		return id === undefined ? undefined : { id };
	},
});

const store = bindBucket(items);
const params = store.parseKey(storedKey); // { id } or undefined
if (params) await store.delete(params);
```

The bound `parseKey` also rebuilds the key from what the definition parsed and
answers `undefined` when it differs, so a parser looser than `key` cannot
accept a foreign key. Without a `parseKey` on the definition it throws a
`TypeError`, and a throw inside the definition's own `parseKey` propagates.

If `P` itself includes `undefined`, a miss and a valid key cannot be told
apart: the answer `undefined` is both. Keep `undefined` out of `P`.

What `contentType` and `maxSize` do is [Writing](writes.md); they are guards
on `put`, and nothing else on the object goes through them.

`defineBucket` refuses a definition that could never work, at import time:

```ts
defineBucket({ bucket: '', key: () => 'k' });
// TypeError: defineBucket: a bucket definition needs a bucket

defineBucket({ bucket: 'b', key: () => 'k', maxSize: 0 });
// TypeError: defineBucket: "b" has a maxSize of 0; it is a number of bytes…

defineBucket({ bucket: 'b', key: () => 'k', contentType: [] });
// TypeError: … accepts an empty list of content types, so nothing could ever
// be written. Leave `contentType` out to accept anything
```

The definition it gives back is frozen, so it cannot drift once it is shared.

## Binding it

`options` is Bun's own `S3Options` without `bucket` — the bucket comes from
the definition, and a call may never change it — plus `timeoutMs`, which is
this package's own. It is optional: given none, Bun reads its own `S3_*` /
`AWS_*` environment variables.

| option | |
| --- | --- |
| `timeoutMs` | `number`, whole milliseconds, 1 or more. Default: none, so Bun's own limit of 360 s (measured). The deadline of `put`, `stat`, `exists`, `bytes`, `slice`, `text`, `delete` and `list`: no answer in time is an `S3Error` coded `TIMEOUT`, and the request is aborted. It covers a whole `put`, an upload included, so a default sized for reads can cut a large one: give that `put` its own `timeoutMs`. A call's own `{ timeoutMs }` wins. It never reaches the `S3Client`. A bad value is a bare `TypeError` from `bindBucket` (wiring), and a `WRONG_OPTION` on a call — see [Deadlines](reads.md#deadlines) |

```ts
const store = bindBucket(avatars); // credentials from the environment
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `endpoint` | `string` | AWS | the service's URL; anything S3-compatible Bun can sign for |
| `publicEndpoint` | `string` | `endpoint` | the origin browsers reach the service at, when it is not `endpoint`. `presignGet`, `presignPut` and `presignPost` are signed for it; every other call goes to `endpoint`. See [Presigned URLs](presigned-urls.md#a-public-origin-for-browsers-an-internal-one-for-the-server). A value that is not an absolute URL is a `TypeError` from `bindBucket` |
| `accessKeyId` / `secretAccessKey` | `string` | `$S3_*` / `$AWS_*` | the credentials |
| `sessionToken` | `string` | `$AWS_SESSION_TOKEN` | for temporary credentials |
| `region` | `string` | `$S3_REGION` / `$AWS_REGION` | the region to sign for |
| `virtualHostedStyle` | `boolean` | `false` | `bucket.host` URLs instead of `host/bucket`; a service that is not AWS usually wants it left off |
| `acl`, `storageClass` | see [Writing](writes.md) | — | a default for every object this client writes |
| `retry`, `partSize`, `queueSize` | `number` | Bun's | the client's own transfer tuning. A [`put`](writes.md) takes none of these: it is one PUT |

Each bound bucket holds an `S3Client` of its own. S3 is stateless HTTP —
there is no connection to share, and **nothing to close**.

## Everything this package does not wrap

```ts
store.client;               // Bun's S3Client
store.file({ userId: 'u1' }); // Bun's lazy S3File
```

`file(params)` is the handle for `.stream()`, `.slice()`, `.writer()` and the
rest, keyed by the definition rather than by a string you typed. It is also
the way to write a body in parts, which `put` does not do.

## Types a caller names

```ts
import type { BoundBucket, ParamsOf } from '@softistx/s3';

type AvatarParams = ParamsOf<typeof avatars>; // { userId: string }

async function purge(bucket: BoundBucket<AvatarParams>, userId: string) {
	await bucket.delete({ userId });
}
```

`stat` gives back Bun's own `S3Stats`, which this package does not re-export:
import it from `bun` where you need to name it.

## Next

- [Writing](writes.md) — `put`, its options, and the guards.
- [Reading](reads.md) — `bytes`, `slice`, `text`, `stat`, `exists` and `list`.
- [Presigned URLs](presigned-urls.md) — the same definition, signed.
