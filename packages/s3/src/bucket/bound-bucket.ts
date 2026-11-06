import type { S3Client, S3File, S3Stats } from 'bun';
import type { PresignGetOptions, PresignOptions } from './operations/presign';
import type {
	PresignedPost,
	PresignPostOptions,
} from './operations/presign-post';
import type {
	ByteRange,
	CallOptions,
	ObjectPage,
	OpenedObject,
	OpenOptions,
	PutBody,
	PutOptions,
	StreamBody,
} from './types';

/** A bucket bound to credentials: the definition, with somewhere to put it. */
export interface BoundBucket<P> {
	/** The client this holds, for anything this package does not wrap. */
	readonly client: S3Client;
	/** The key this would use, for a caller that needs the string itself. */
	keyFor(params: P): string;
	/**
	 * The parameters a stored key was built from, or `undefined` when the key
	 * does not belong to this bucket's `key` function (the definition's
	 * `parseKey` found no match, or what it found does not rebuild the same
	 * key). Throws a `TypeError` when the definition has no `parseKey`, and a
	 * throw inside the definition's own `parseKey` propagates. When `P` itself
	 * includes `undefined`, a miss and a valid key cannot be told apart.
	 */
	parseKey(key: string): P | undefined;
	/** Bun's own lazy handle: `.stream()`, `.slice()`, `.writer()` and the rest. */
	file(params: P): S3File;
	/**
	 * Writes it, once the bucket's content type and size have accepted it.
	 *
	 * Beyond `type`, an option here describes **this object** — how it is
	 * served back (`contentDisposition`, `contentEncoding`), who may read it
	 * (`acl`), what it costs to keep (`storageClass`) — or how a large body is
	 * uploaded (`partSize`, `queueSize`, `retry`).
	 *
	 * With a deadline (`timeoutMs`, or the bucket's) it goes over `fetch` on a
	 * URL Bun signs, so no answer in time aborts the request and rejects with
	 * `TIMEOUT`. For a body that is not streamed with a `size`, **the deadline
	 * covers the whole upload**, so a large `put` wants its own `timeoutMs`;
	 * and a body that is not a string, bytes or a `Blob` of known size (a
	 * stream) is **read into memory** first, inside the deadline.
	 */
	put(
		params: P,
		body: PutBody | ReadableStream<Uint8Array>,
		options?: PutOptions & CallOptions,
	): Promise<void>;
	/**
	 * Streams it, never held in memory; `size` is the exact length. `TOO_LARGE`,
	 * `SIZE_MISMATCH` and `SOURCE_FAILED` leave nothing stored.
	 *
	 * The call's own `timeoutMs` is an **idle** deadline: it bounds each wait
	 * (the connection, the source's next chunk, the service taking it, its
	 * answer after the last byte) and starts over after each, so a slow transfer
	 * that keeps moving is never cut. The bucket's default `timeoutMs` does not
	 * apply to a streamed put.
	 */
	put(
		params: P,
		body: StreamBody,
		options: PutOptions & CallOptions & { size: number },
	): Promise<void>;
	/** The bytes, or `undefined` when there is no such object. */
	bytes(params: P, options?: CallOptions): Promise<Uint8Array | undefined>;
	/**
	 * A stream of exactly bytes `[start, end)` of the object (`end` exclusive,
	 * like `Blob.slice`), or `undefined` when there is no such object.
	 *
	 * An `end` past the object is cut at its end, and a `start` at or past it
	 * gives an empty stream, as does `start === end`. A range that is not two
	 * whole numbers with `0 <= start <= end` is a `WRONG_OPTION`.
	 *
	 * With a deadline (`timeoutMs`, or the bucket's) it is a signed `fetch`
	 * with an HTTP `Range` header, so a stalled service rejects with `TIMEOUT`;
	 * the range is then **read into memory** inside the deadline and the
	 * stream replays it. Without one it is Bun's `file.slice(start, end)`.
	 */
	slice(
		params: P,
		range: ByteRange,
		options?: CallOptions,
	): Promise<ReadableStream<Uint8Array> | undefined>;
	/**
	 * The object as a **stream**, with what the service said about it, or
	 * `undefined` when there is no such object. Nothing is buffered: the
	 * first chunk arrives as the service sends it.
	 *
	 * `range` asks for one byte range (`{ start, end? }` with `end` exclusive,
	 * or `{ suffix }`); the answer carries `contentRange` and a
	 * `contentLength` of the range. A range that starts at or past the end is
	 * a `RANGE_NOT_SATISFIABLE` (map it to 416; `error.size` is the size).
	 *
	 * The deadline (`timeoutMs`, or the bucket's) covers the time until the
	 * response **headers** only: the body then streams with none, so a slow
	 * reader is never cut off. Cancelling `stream` aborts the request.
	 */
	open(params: P, options?: OpenOptions): Promise<OpenedObject | undefined>;
	/** The body as text, or `undefined` when there is no such object. */
	text(params: P, options?: CallOptions): Promise<string | undefined>;
	exists(params: P, options?: CallOptions): Promise<boolean>;
	/** What the service knows about it, or `undefined` when it is not there. */
	stat(params: P, options?: CallOptions): Promise<S3Stats | undefined>;
	/** Removes it. S3 does not say whether anything was there, and nor does this. */
	delete(params: P, options?: CallOptions): Promise<void>;
	/**
	 * One page of the bucket, in this repository's cursor shape. `startAfter`
	 * lists only the keys after that key (ListObjectsV2 `start-after`), to
	 * resume from a key already known; later pages follow by `cursor`.
	 */
	list(
		options?: {
			prefix?: string;
			limit?: number;
			cursor?: string | null;
			startAfter?: string;
		} & CallOptions,
	): Promise<ObjectPage>;
	/**
	 * A URL that reads this object, signed (for `publicEndpoint` when bound
	 * with one). `contentDisposition` signs the header the download is served
	 * with, for a link that saves under a name.
	 */
	presignGet(params: P, options?: PresignGetOptions): string;
	/**
	 * A URL that writes this object, signed. It constrains the key and the
	 * deadline, and **nothing else** — not the size, not the content type.
	 */
	presignPut(params: P, options?: PresignOptions): string;
	/**
	 * The form a browser posts to upload this object, signed. Unlike
	 * `presignPut`, the **service** holds the upload to a size range and a
	 * content type — by default the bucket's own `maxSize` and single
	 * `contentType`. Post `fields` first and the file last.
	 */
	presignPost(params: P, options?: PresignPostOptions): PresignedPost;
}
