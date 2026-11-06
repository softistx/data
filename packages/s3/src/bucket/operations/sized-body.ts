import { S3Error } from '../../errors/s3-error';
import type { BucketContext } from '../context';
import { shapeOf } from '../shape';
import type { PutBody, StreamBody } from '../types';

/** A body that streams: it needs a `size`, and a `size` needs it. */
export function isStreamBody(body: unknown): body is StreamBody {
	return (
		body instanceof ReadableStream ||
		(typeof body === 'object' &&
			body !== null &&
			typeof (body as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
				'function')
	);
}

/** A write the caller sized: a stream, and its exact length. */
export type SizedBody = { body: StreamBody; size: number };
/** A write that is not sized: the body goes the way it always did. */
export type PlainBody = { body: PutBody; size?: undefined };

/**
 * Sorts a write into sized or plain, and refuses a `size` that is not a whole
 * number of bytes, 0 or more, or that comes with a body which is not a stream
 * (a string, bytes or a `Blob` know their own length), and an `AsyncIterable`
 * that comes without one. Before anything is sent.
 */
export function classify(
	key: string,
	body: PutBody | StreamBody,
	size: unknown,
	where: string,
): SizedBody | PlainBody {
	const streams = isStreamBody(body);
	if (size === undefined) {
		if (streams && !(body instanceof ReadableStream)) {
			throw new S3Error(
				'WRONG_OPTION',
				key,
				`an AsyncIterable body needs \`size\`, the number of bytes it will give (${where})`,
			);
		}
		// An `AsyncIterable` that is not a `ReadableStream` was refused above,
		// and `PutBody` already holds the stream.
		return { body: body as PutBody };
	}
	if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
		throw new S3Error(
			'WRONG_OPTION',
			key,
			`size is a whole number of bytes, 0 or more; got ${shapeOf(size)} (${where})`,
		);
	}
	if (!streams) {
		throw new S3Error(
			'WRONG_OPTION',
			key,
			`size goes with a ReadableStream or an AsyncIterable body; this body ` +
				`knows its own length (${where})`,
		);
	}
	return { body, size };
}

/** Refuses a declared `size` above the bucket's `maxSize`, before any read. */
export function checkDeclaredSize<P>(
	context: BucketContext<P>,
	key: string,
	size: number,
	where: string,
): void {
	const { maxSize, bucket } = context.definition;
	if (maxSize !== undefined && size > maxSize) {
		throw new S3Error(
			'TOO_LARGE',
			key,
			`"${bucket}" accepts ${maxSize} bytes at most, and this body is ` +
				`${size} (${where})`,
		);
	}
}

/** The stream the transfer reads, and the failure it found, if any. */
export interface Counted {
	body: ReadableStream<Uint8Array>;
	/** Set once the source ended short, ran long or failed; the transfer is aborted. */
	failure(): S3Error | undefined;
}

type Read = { done: true } | { done: false; value: Uint8Array };

/**
 * The source as a stream that gives exactly `size` bytes, pulled one chunk at
 * a time (nothing is held beyond the chunk in flight and the one read ahead).
 *
 * The last chunk is held back until the source has been read once more and
 * has said it is done: a source with more to give raises `SIZE_MISMATCH`
 * before that chunk is sent, so a body that is too long is never completed.
 * A source that ends short is `SIZE_MISMATCH` too; one that throws, or gives
 * something that is not bytes, is `SOURCE_FAILED` with its error as `cause`.
 * The source is cancelled on any of them, and when the transfer is.
 *
 * `watch(true)` is called whenever the transfer waits on someone else (the
 * source's next chunk, the service taking a chunk, the service's answer after
 * the last one) and `watch(false)` when that wait is over: the caller's idle
 * deadline.
 */
export function countedStream(
	source: StreamBody,
	size: number,
	key: string,
	where: string,
	watch: (waiting: boolean) => void = () => {},
): Counted {
	let failure: S3Error | undefined;
	let sent = 0;
	let ahead: Read | undefined;
	const reader =
		source instanceof ReadableStream ? source.getReader() : undefined;
	const iterator = reader
		? undefined
		: (source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();

	// Never awaited: a source that is stuck must not hold the transfer's end.
	const stop = (reason?: unknown): void => {
		try {
			const ended = reader ? reader.cancel(reason) : iterator?.return?.();
			void Promise.resolve(ended).catch(() => {});
		} catch {
			// The source is being abandoned; its own failure changes nothing.
		}
	};
	const fail = (error: S3Error) => {
		failure = error;
		stop();
		return error;
	};
	const mismatch = (what: string) =>
		new S3Error(
			'SIZE_MISMATCH',
			key,
			`the stream ${what} the declared size of ${size} bytes; the upload ` +
				`was aborted and nothing is stored (${where})`,
		);
	const sourceFailed = (what: string, cause?: unknown) =>
		new S3Error(
			'SOURCE_FAILED',
			key,
			`the stream ${what} after ${sent} bytes; the upload was aborted and ` +
				`nothing is stored (${where})`,
			{ cause },
		);

	/** The next chunk with bytes in it, or `done`. Empty chunks are skipped. */
	const read = async (): Promise<Read> => {
		for (;;) {
			const step = reader ? await reader.read() : await iterator?.next();
			if (!step || step.done) return { done: true };
			if (!ArrayBuffer.isView(step.value)) {
				throw sourceFailed(`gave ${shapeOf(step.value)}, not bytes`);
			}
			if (step.value.byteLength > 0) return { done: false, value: step.value };
		}
	};

	const body = new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				watch(true);
				try {
					const current = ahead ?? (await read());
					ahead = undefined;
					if (current.done) {
						if (sent !== size) {
							throw mismatch(`ended after ${sent} bytes, short of`);
						}
						controller.close();
						// Only the service's answer is left to wait for.
						watch(true);
						return;
					}
					sent += current.value.byteLength;
					if (sent > size) throw mismatch('has more bytes than');
					if (sent === size) {
						// The last chunk waits for the source to say it is done.
						ahead = await read();
						if (!ahead.done) throw mismatch('has more bytes than');
					}
					controller.enqueue(current.value);
					// Waiting for the service to take it and ask for the next.
					watch(true);
				} catch (reason) {
					const error =
						reason instanceof S3Error ? reason : sourceFailed('failed', reason);
					controller.error(fail(error));
				}
			},
			cancel: (reason) => stop(reason),
		},
		{ highWaterMark: 0 },
	);
	return { body, failure: () => failure };
}
