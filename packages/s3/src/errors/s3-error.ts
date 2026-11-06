/**
 * What went wrong. Each one is in the README's Errors table, and each
 * message it carries has an entry in `docs/troubleshooting.md`, headed by its
 * text.
 */
export type S3ErrorCode =
	/**
	 * The content type is not one this bucket accepts, or none was named where
	 * the bucket names some — on `put` and on `presignPost`, which also
	 * refuses a `{ startsWith }` prefix on a bucket that names its types.
	 */
	| 'WRONG_TYPE'
	/** The body is bigger than this bucket's `maxSize`. */
	| 'TOO_LARGE'
	/** The body's size cannot be known before sending, and `maxSize` is set. */
	| 'UNMEASURABLE'
	/**
	 * An option's own value is not one the service accepts: `acl` or
	 * `storageClass` on a write; `acl` or `expiresIn` on `presignGet`,
	 * `presignPut` and `presignPost`; and on `presignPost`, a `maxSize` or
	 * `minSize` that is not a whole number of bytes, a `maxSize` above the
	 * bucket's own or missing on a bucket without one, a `minSize` above the
	 * `maxSize`, or a `type` that is neither a string nor `{ startsWith }`; and a
	 * `timeoutMs` that is not a whole number of milliseconds, 1 or more.
	 */
	| 'WRONG_OPTION'
	/**
	 * A streamed `put` sent a different number of bytes than the `size` it
	 * declared, short or long. The upload was aborted, so no object is stored.
	 * Raised after the request went out, like `TIMEOUT`.
	 */
	| 'SIZE_MISMATCH'
	/**
	 * The source of a streamed `put` failed or misbehaved after the upload
	 * started: it threw (a client that disconnected, a file that vanished) or
	 * gave a chunk that is not bytes. The upload was aborted, nothing is stored,
	 * and the source's own error is the `cause`. Raised after the request went
	 * out, like `TIMEOUT`.
	 */
	| 'SOURCE_FAILED'
	/**
	 * A call that names `timeoutMs` (or a bucket bound with one) got no answer
	 * in time, and its request was aborted. One of the codes raised **after**
	 * something was sent: the service may still have acted on it.
	 */
	| 'TIMEOUT'
	/**
	 * `open` was given a byte range that starts at or past the end of the
	 * object (or any range of an empty one): the service answers 416. The
	 * error's `objectSize` is the object's size in bytes when the service said
	 * it. Also raised for a `{ suffix }` range when the service ignored `Range` and
	 * sent no `Content-Length` (no `objectSize`). Raised from the service's answer, so after a request was sent; it is a
	 * read, so nothing was changed.
	 */
	| 'RANGE_NOT_SATISFIABLE';

/**
 * This package's error class for refusals, and every one of them is thrown
 * **before** anything is sent, except `TIMEOUT`, `SIZE_MISMATCH`, `SOURCE_FAILED`
 * and `RANGE_NOT_SATISFIABLE`, the codes raised after a request went out (the
 * last is the service's own answer to a read, which changed nothing). The
 * package also throws a `TypeError` for a
 * bucket definition that could never work, a `bindBucket` `timeoutMs` default
 * that is not whole milliseconds, or a `presignPost` secret that is not Bun's, and a plain `Error` when the URL Bun signed cannot be read. S3's
 * own failures come back as they are, from Bun's client.
 */
export class S3Error extends Error {
	readonly code: S3ErrorCode;
	/** The object key it was about — the bucket and the key, never the body. */
	readonly key: string;
	/**
	 * Only on `RANGE_NOT_SATISFIABLE`, and only when the service said it: the
	 * object's size in bytes. Absent on every other error.
	 */
	declare readonly objectSize?: number;

	constructor(
		code: S3ErrorCode,
		key: string,
		message: string,
		options?: { cause?: unknown; objectSize?: number },
	) {
		super(
			message,
			options?.cause === undefined ? undefined : { cause: options.cause },
		);
		if (options?.objectSize !== undefined) this.objectSize = options.objectSize;
		this.name = 'S3Error';
		this.code = code;
		this.key = key;
	}
}
