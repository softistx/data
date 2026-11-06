// What this package refuses. Checked by `tsc --noEmit`, never run: a refusal
// that stops holding fails the typecheck on its unused directive.
import { bindBucket, defineBucket } from '../../src';
import { avatars, uploads } from '../fixtures';

const store = bindBucket(avatars);
const anything = bindBucket(uploads);

// The key's parameters are the definition's, and what comes back is typed.
const key: string = store.keyFor({ userId: 'u1' });
void key;
const found: Promise<Uint8Array | undefined> = store.bytes({ userId: 'u1' });
void found;
const asText: Promise<string | undefined> = store.text({ userId: 'u1' });
void asText;

// @ts-expect-error this bucket's key is built from a `userId`
store.keyFor({ id: 'u1' });

// @ts-expect-error `userId` is a string
store.keyFor({ userId: 1 });

// @ts-expect-error this bucket's key needs both parts
anything.keyFor({ folder: 'a' });

// `parseKey` answers the definition's params, or undefined.
const parsed: { userId: string } | undefined = store.parseKey('u1.png');
void parsed;

// @ts-expect-error a miss is possible, so the answer is not always params
const sure: { userId: string } = store.parseKey('u1.png');
void sure;

// @ts-expect-error a key is a string
store.parseKey(1);

defineBucket({
	bucket: 'b',
	key: (p: { id: string }) => p.id,
	// @ts-expect-error the parse must give the params `key` takes
	parseKey: (key) => ({ nope: key }),
});

// The same parameters guard every operation, not only `keyFor`.

// @ts-expect-error a write is for an object this bucket can name
store.put({ id: 'u1' }, 'body');

// @ts-expect-error the write option is `type`
store.put({ userId: 'u1' }, 'body', { contentType: 'image/png' });

// A write says what the object **is**, never where it goes: the bucket, the
// endpoint, the region and the credentials belong to the bound bucket.
store.put({ userId: 'u1' }, 'body', { type: 'image/png' });
store.put({ userId: 'u1' }, 'body', {
	type: 'image/png',
	contentDisposition: 'inline',
	storageClass: 'STANDARD_IA',
});
// @ts-expect-error a write does not choose its bucket
store.put({ userId: 'u1' }, 'body', { bucket: 'somewhere-else' });
// @ts-expect-error nor where it is sent
store.put({ userId: 'u1' }, 'body', { endpoint: 'http://127.0.0.1:1' });
// @ts-expect-error nor whose credentials it is sent with
store.put({ userId: 'u1' }, 'body', { accessKeyId: 'someone-else' });
// @ts-expect-error nor which region answers for it
store.put({ userId: 'u1' }, 'body', { region: 'eu-west-3' });
// @ts-expect-error `partSize` is the client's, not a write's — a put is one PUT
store.put({ userId: 'u1' }, 'body', { partSize: 5 * 1024 * 1024 });
// @ts-expect-error `queueSize` is the client's too, and one PUT has no queue
store.put({ userId: 'u1' }, 'body', { queueSize: 2 });
// @ts-expect-error `retry` is the client's, given once to `bindBucket`
store.put({ userId: 'u1' }, 'body', { retry: 5 });
// @ts-expect-error a signed URL is for the bucket it was bound to
store.presignGet({ userId: 'u1' }, { bucket: 'somewhere-else' });
// @ts-expect-error a signed PUT does not choose its bucket either
store.presignPut({ userId: 'u1' }, { bucket: 'somewhere-else' });

// @ts-expect-error a read is for an object this bucket can name
void store.bytes({ id: 'u1' });

// @ts-expect-error a stat is for an object this bucket can name
void store.stat({ id: 'u1' });

// @ts-expect-error a delete is for an object this bucket can name
void store.delete({ id: 'u1' });

// A signed GET can ask for a download name; a signed PUT has no use for one.
store.presignGet({ userId: 'u1' }, { contentDisposition: 'attachment' });
store.presignPut(
	{ userId: 'u1' },
	// @ts-expect-error a presigned PUT signs no response header; it takes none
	{ contentDisposition: 'attachment' },
);

// @ts-expect-error a presigned PUT is for one object, so it needs its params
store.presignPut();

store.presignPut(
	{ userId: 'u1' },
	// @ts-expect-error a presigned PUT constrains no content type; it takes none
	{ type: 'image/png' },
);

// @ts-expect-error a bucket definition needs a bucket
defineBucket({ key: (id: string) => id });

// @ts-expect-error a bucket definition needs a key
defineBucket({ bucket: 'b' });

defineBucket({
	bucket: 'b',
	// @ts-expect-error a key is a string; an object key has no other kind
	key: (id: string) => id.length,
});

defineBucket({
	bucket: 'b',
	key: (id: string) => id,
	// @ts-expect-error `maxSize` is a number of bytes
	maxSize: '1mb',
});

defineBucket({
	bucket: 'b',
	key: (id: string) => id,
	// @ts-expect-error the option is `contentType`
	contentTypes: ['image/png'],
});

// @ts-expect-error a presigned URL is for one object, so it needs its params
store.presignGet();

store.presignGet(
	{ userId: 'u1' },
	// @ts-expect-error `expiresIn` is a number of seconds
	{ expiresIn: '1h' },
);

store.presignGet(
	{ userId: 'u1' },
	// @ts-expect-error an `acl` is one the service accepts, not any string
	{ acl: 'everyone' },
);

// @ts-expect-error an `acl` is one the service accepts, not any string
void store.put({ userId: 'u1' }, 'x', { acl: 'everyone' });

// @ts-expect-error a `storageClass` is one the service has, not any string
void store.put({ userId: 'u1' }, 'x', { storageClass: 'CHEAP' });

// A stream is sized, and only a stream: the length goes with the body.
declare const readable: ReadableStream<Uint8Array>;
declare const chunks: AsyncIterable<Uint8Array>;
void store.put({ userId: 'u1' }, readable); // legal: held in memory, as before
void store.put({ userId: 'u1' }, readable, { size: 10 });
void store.put({ userId: 'u1' }, chunks, { size: 10, timeoutMs: 1000 });
// @ts-expect-error an AsyncIterable needs its size
void store.put({ userId: 'u1' }, chunks);
// @ts-expect-error an AsyncIterable needs its size
void store.put({ userId: 'u1' }, chunks, { type: 'image/png' });
// @ts-expect-error a string knows its own length
void store.put({ userId: 'u1' }, 'x', { size: 1 });
// @ts-expect-error bytes know their own length
void store.put({ userId: 'u1' }, new Uint8Array(1), { size: 1 });
// @ts-expect-error a Blob knows its own length
void store.put({ userId: 'u1' }, new Blob(['x']), { size: 1 });

// @ts-expect-error a listing pages by cursor; there is no page number
void store.list({ page: 2 });

// The page is this repository's cursor shape.
void store.list({ prefix: 'a/', limit: 10, cursor: null }).then((page) => {
	const next: string | null = page.nextCursor;
	const first: string | undefined = page.items[0]?.key;
	void next;
	void first;
	// @ts-expect-error a listing says nothing about a total
	void page.total;
});

// A presigned POST is for one object, and gives back the form a browser posts.
const form: { url: string; fields: Record<string, string> } = store.presignPost(
	{ userId: 'u1' },
	{ type: 'image/png', maxSize: 512 },
);
void form;
anything.presignPost(
	{ folder: 'a', name: 'b' },
	{ maxSize: 1024, minSize: 1, type: { startsWith: 'image/' } },
);

// @ts-expect-error a presigned POST is for one object, so it needs its params
store.presignPost();

// @ts-expect-error and those params are the definition's
store.presignPost({ id: 'u1' });

// @ts-expect-error a signed POST does not choose its bucket
store.presignPost({ userId: 'u1' }, { bucket: 'somewhere-else' });
// @ts-expect-error nor where it is posted
store.presignPost({ userId: 'u1' }, { endpoint: 'http://127.0.0.1:1' });
// @ts-expect-error nor which region signs it
store.presignPost({ userId: 'u1' }, { region: 'eu-west-3' });

store.presignPost(
	{ userId: 'u1' },
	// @ts-expect-error `maxSize` is a number of bytes
	{ maxSize: '1mb' },
);

store.presignPost(
	{ userId: 'u1' },
	// @ts-expect-error a prefix is `{ startsWith }`, not a pattern
	{ type: /^image\// },
);

store.presignPost(
	{ userId: 'u1' },
	// @ts-expect-error an `acl` is one the service accepts, not any string
	{ acl: 'everyone' },
);

// A deadline is a number of milliseconds, on the calls that wait on the
// service and on the bucket's defaults.
store.stat({ userId: 'u1' }, { timeoutMs: 5000 });
store.bytes({ userId: 'u1' }, { timeoutMs: undefined });
// @ts-expect-error `timeoutMs` is a number
store.text({ userId: 'u1' }, { timeoutMs: '5000' });
// @ts-expect-error a call takes `timeoutMs` and nothing else (no caller signal)
store.exists({ userId: 'u1' }, { signal: new AbortController().signal });
bindBucket(avatars, { timeoutMs: 5000 });
// @ts-expect-error the bucket's default is a number too
bindBucket(avatars, { timeoutMs: '5000' });
// A write and a listing wait on the service too.
store.put({ userId: 'u1' }, 'body', { type: 'image/png', timeoutMs: 5000 });
void store.list({ prefix: 'u', limit: 10, timeoutMs: 5000 });
void store.list({ prefix: 'u', startAfter: 'u/0042', timeoutMs: 5000 });
// @ts-expect-error startAfter is a key
void store.list({ startAfter: 42 });
// @ts-expect-error `timeoutMs` is a number on a write
store.put({ userId: 'u1' }, 'body', { timeoutMs: '5000' });
// @ts-expect-error and on a listing
void store.list({ timeoutMs: '5000' });
// @ts-expect-error a write takes no caller signal either
store.put({ userId: 'u1' }, 'body', { signal: new AbortController().signal });
// @ts-expect-error nor does a listing
void store.list({ signal: new AbortController().signal });

// `open` takes the definition's params, and one of the two range shapes.
void store.open(
	{ userId: 'u1' },
	{ range: { start: 0, end: 10 }, timeoutMs: 5 },
);
void store.open({ userId: 'u1' }, { range: { suffix: 10 } });
// @ts-expect-error `open` takes the definition's params
void store.open({ id: 'u1' });
// @ts-expect-error a range has a `start` or a `suffix`: `end` alone is neither
void store.open({ userId: 'u1' }, { range: { end: 10 } });
// @ts-expect-error a suffix takes no start
void store.open({ userId: 'u1' }, { range: { suffix: 5, start: 0 } });
// @ts-expect-error nor does a start take a suffix
void store.open({ userId: 'u1' }, { range: { start: 0, suffix: 5 } });
// @ts-expect-error `open` takes no caller signal
void store.open({ userId: 'u1' }, { signal: new AbortController().signal });
