/**
 * One bucket: which one it is, how an object's key is built from the things
 * that identify it, and what this application is willing to put in it.
 *
 * The key is a **function**, not a template, so nothing is spelled by hand at
 * a call site and a renamed parameter is a compile error.
 */
export interface BucketDefinition<P> {
	/** The bucket's name on the service. */
	readonly bucket: string;
	/** The object's key, from whatever identifies it. */
	readonly key: (params: P) => string;
	/**
	 * The way back from `key`: the parameters a stored key was built from, or
	 * `undefined` when the key is not one this bucket's `key` builds. Left out,
	 * the bound bucket's `parseKey` refuses to answer. Write it as the inverse
	 * of `key`, next to it; the bound `parseKey` also checks that
	 * `key(parseKey(k)) === k`, so a parser that drifts answers `undefined`.
	 *
	 * A throw inside this function propagates to the caller of the bound
	 * `parseKey`; return `undefined` for a key that is not yours. When `P`
	 * itself includes `undefined`, a miss and a valid key cannot be told apart.
	 */
	readonly parseKey?: ((key: string) => P | undefined) | undefined;
	/**
	 * The content types this bucket accepts. A write of anything else is
	 * refused **before it is sent**. Left out, anything goes.
	 */
	readonly contentType?: string | readonly string[] | undefined;
	/**
	 * The biggest body this bucket accepts, in bytes, refused before it is
	 * sent. Left out, anything goes — see the Traps about bodies whose size
	 * cannot be known in advance.
	 */
	readonly maxSize?: number;
}

/** What a listing says about one object. */
export interface StoredObject {
	key: string;
	/** Bytes, or `undefined` when the service did not say. */
	size: number | undefined;
	lastModified: Date | undefined;
	eTag: string | undefined;
}

/**
 * One page of a listing. The same shape as the `CursorPage` of
 * `@softistx/drizzle` and `@softistx/mongo`, so a caller pages the same way here —
 * S3's `continuationToken` is what `nextCursor` carries.
 */
export interface ObjectPage {
	items: StoredObject[];
	/** Pass it as `cursor` for the next page; `null` on the last one. */
	nextCursor: string | null;
}

/** What a definition's `key` takes, so a caller can write its own helper. */
export type ParamsOf<D> = D extends BucketDefinition<infer P> ? P : never;

import type { S3Client, S3Options } from 'bun';

/**
 * Everything Bun's own `write` takes — a string, bytes, a `Blob`, a stream, a
 * `Response`. A bucket with a `maxSize` refuses the ones whose size cannot be
 * known before sending; one without accepts them all.
 */
export type PutBody = Parameters<S3Client['write']>[1];

/**
 * What a single write may say about **the object it stores**.
 *
 * Picked out of Bun's own `S3Options` rather than written again here, so a
 * Bun release that changes one of these is a compile error instead of a
 * silent drift.
 *
 * Only what describes the object is here. The credentials, the endpoint, the
 * bucket and the region belong to the bound bucket — naming them per write
 * would let one call store the object somewhere the definition never
 * described. `partSize`, `queueSize` and `retry` are not here either:
 * measured on bun 1.4.2 against a 12 MiB body, a `put` with `partSize` set
 * and one without produce the **same** ETag, with no `-<parts>` suffix — so
 * a single PUT either way, and offering them would promise a multipart
 * upload this package does not do. `bindBucket` still takes them, where they
 * are the client's own.
 *
 * `type` is the one the guards read — see `effectiveType`. The rest reach
 * the service untouched.
 */
export type PutOptions = Pick<
	S3Options,
	'type' | 'acl' | 'storageClass' | 'contentDisposition' | 'contentEncoding'
>;

/**
 * What a call that waits on the service may say: how long it waits.
 * `undefined` takes the bound bucket's own `timeoutMs`, if it has one, and
 * otherwise Bun's limit, which is 360 s.
 */
export interface CallOptions {
	/**
	 * Whole milliseconds, 1 or more. No answer by then rejects with an
	 * `S3Error` coded `TIMEOUT`, and the request is aborted.
	 */
	timeoutMs?: number | undefined;
}

/**
 * What a streamed `put` adds: the stream's length. With `size`, the body is a
 * `ReadableStream` or an `AsyncIterable` of bytes and goes out as it is read,
 * never held whole; `size` is checked against the bucket's `maxSize` before
 * anything is sent, and against the bytes actually sent.
 */
export interface StreamOptions {
	/** The exact number of bytes the stream will give: a whole number, 0 or more. */
	size?: number | undefined;
}

/** A body `put` streams when it is given a `size`. */
export type StreamBody = ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;

/**
 * A byte range of an object, **end exclusive** like `Blob.slice`: `start`
 * is the first byte read and `end` the first byte not read, so
 * `{ start: 100, end: 200 }` is 100 bytes. Both are whole numbers, `start`
 * from 0 and `end` at or above `start`.
 */
export interface ByteRange {
	start: number;
	end: number;
}

/**
 * One byte range for `open`: `{ start, end }` is bytes `[start, end)` (`end`
 * exclusive, like `slice`), `{ start }` runs to the end of the object, and
 * `{ suffix }` is the last `suffix` bytes.
 */
export type OpenRange =
	| { start: number; end?: number | undefined; suffix?: never }
	| { suffix: number; start?: never; end?: never };

export type OpenOptions = CallOptions & {
	range?: OpenRange | undefined;
};

/**
 * What `open` hands back once the service has answered with its headers.
 * The bytes are the ones stored: a `contentEncoding` of `gzip` is not undone.
 */
export interface OpenedObject {
	/** The body, streamed. Cancelling it aborts the request. */
	stream: ReadableStream<Uint8Array>;
	/**
	 * The whole object's size in bytes, even when a range was asked;
	 * `undefined` when the service did not say.
	 */
	size: number | undefined;
	/**
	 * The bytes this stream carries: `size`, or the range's length;
	 * `undefined` when the service did not say.
	 */
	contentLength: number | undefined;
	contentType: string | undefined;
	/** `Content-Encoding` as stored, such as `gzip`. */
	contentEncoding: string | undefined;
	contentDisposition: string | undefined;
	cacheControl: string | undefined;
	/** The ETag, quoted, as the service sent it. */
	eTag: string | undefined;
	lastModified: Date | undefined;
	/** `bytes 0-9/100` when a range was asked, else `undefined`. */
	contentRange: string | undefined;
}
