import { S3Client, type S3File, type S3Options, type S3Stats } from 'bun';
import { bucketContext, keyOf, parseKeyOf } from './context';
import { isWholeMs } from './operations/deadline';
import { listObjects } from './operations/list';
import { openObject } from './operations/open';
import {
	type PresignGetOptions,
	type PresignOptions,
	presignGetUrl,
	presignPutUrl,
} from './operations/presign';
import {
	type PresignedPost,
	type PresignPostOptions,
	presignPostForm,
} from './operations/presign-post';
import {
	objectExists,
	readBytes,
	readText,
	statObject,
} from './operations/reads';
import { sliceObject } from './operations/slice';
import { deleteObject, putObject } from './operations/writes';
import { shapeOf } from './shape';
import type {
	BucketDefinition,
	ByteRange,
	CallOptions,
	ObjectPage,
	OpenedObject,
	OpenOptions,
	PutBody,
	PutOptions,
} from './types';

/**
 * Bun's own `S3Options` without `bucket`, plus the bucket's default
 * `timeoutMs` for `put`, `bytes`, `slice`, `text`, `exists`, `stat`, `delete` and
 * `list`. A call's own `timeoutMs` wins. It never reaches the `S3Client`.
 * It bounds a whole `put`, an upload included: give a large one its own.
 */
export type BindOptions = Omit<S3Options, 'bucket'> &
	CallOptions & {
		/**
		 * The origin browsers reach the service at, when it is not `endpoint`
		 * (`https://media.example.com` in front of `http://minio:9000`).
		 * `presignGet`, `presignPut` and `presignPost` are signed for it; every
		 * other call goes to `endpoint`, so the server does not hairpin through
		 * the proxy. Left out, everything uses `endpoint`. It never reaches the
		 * `S3Client`. Anything that is not an absolute URL is a `TypeError`.
		 */
		publicEndpoint?: string | undefined;
	};

export type {
	PresignedPost,
	PresignGetOptions,
	PresignOptions,
	PresignPostOptions,
};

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
	 * `TIMEOUT`. **The deadline covers the whole upload**, so a large `put`
	 * wants its own `timeoutMs`; and a body that is not a string, bytes or a
	 * `Blob` of known size (a stream) is **read into memory** first, inside
	 * the deadline.
	 */
	put(
		params: P,
		body: PutBody,
		options?: PutOptions & CallOptions,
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

/** An endpoint without trailing slashes, so `https://x/` equals `https://x`. */
const trimmed = (endpoint: string | undefined) => endpoint?.replace(/\/+$/, '');

/**
 * Binds a bucket definition to credentials.
 *
 * ```ts
 * const store = bindBucket(avatars, {
 * 	endpoint: process.env.S3_ENDPOINT,
 * 	accessKeyId: process.env.S3_KEY,
 * 	secretAccessKey: process.env.S3_SECRET,
 * });
 * await store.put({ userId: 'u1' }, png, { type: 'image/png' });
 * ```
 *
 * Given no options, Bun reads its own `S3_*` / `AWS_*` environment variables.
 *
 * Each bound bucket holds an `S3Client` of its own. S3 is stateless HTTP —
 * there is no connection to share, and nothing to close.
 */
export function bindBucket<P>(
	definition: BucketDefinition<P>,
	options: BindOptions = {},
): BoundBucket<P> {
	const { timeoutMs, publicEndpoint, ...clientOptions } = options;
	// Wiring, not a request: a bare `TypeError`, like the other definition-time
	// refusals. Only the per-call value, which can come from a request, is coded.
	if (timeoutMs !== undefined && !isWholeMs(timeoutMs)) {
		throw new TypeError(
			`bindBucket on "${definition.bucket}": timeoutMs is a whole number of ` +
				`milliseconds, 1 or more; got ${shapeOf(timeoutMs)}`,
		);
	}
	if (publicEndpoint !== undefined && !URL.canParse(publicEndpoint)) {
		throw new TypeError(
			`bindBucket on "${definition.bucket}": publicEndpoint is an absolute ` +
				`URL such as https://media.example.com; got ${shapeOf(publicEndpoint)}`,
		);
	}
	const deadline = timeoutMs;
	const client = new S3Client({ ...clientOptions, bucket: definition.bucket });
	// A presigned URL is bound to the host it was signed for, and the browser
	// opens it: it needs the public origin, while the server's own calls keep
	// the internal one.
	const presignClient =
		publicEndpoint === undefined ||
		trimmed(publicEndpoint) === trimmed(options.endpoint)
			? client
			: new S3Client({
					...clientOptions,
					endpoint: publicEndpoint,
					bucket: definition.bucket,
				});
	const context = bucketContext(
		client,
		definition,
		options.secretAccessKey,
		deadline,
		presignClient,
	);
	return {
		client,
		keyFor: (params) => keyOf(context, params),
		parseKey: (key) => parseKeyOf(context, key),
		file: (params) => client.file(keyOf(context, params)),
		put: (params, body, putOptions) =>
			putObject(context, params, body, putOptions),
		bytes: (params, callOptions) => readBytes(context, params, callOptions),
		slice: (params, range, callOptions) =>
			sliceObject(context, params, range, callOptions),
		open: (params, openOptions) => openObject(context, params, openOptions),
		text: (params, callOptions) => readText(context, params, callOptions),
		exists: (params, callOptions) => objectExists(context, params, callOptions),
		stat: (params, callOptions) => statObject(context, params, callOptions),
		delete: (params, callOptions) => deleteObject(context, params, callOptions),
		list: (listOptions) => listObjects(context, listOptions),
		presignGet: (params, presignOptions) =>
			presignGetUrl(context, params, presignOptions),
		presignPut: (params, presignOptions) =>
			presignPutUrl(context, params, presignOptions),
		presignPost: (params, postOptions) =>
			presignPostForm(context, params, postOptions),
	};
}
