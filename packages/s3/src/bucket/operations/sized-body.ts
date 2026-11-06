import { S3Error } from '../../errors/s3-error';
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

/**
 * Refuses a `size` that is not a whole number of bytes, 0 or more, or that
 * comes with a body which is not a stream (a string, bytes or a `Blob` know
 * their own length), and a stream that comes without one. Before anything
 * is sent.
 */
export function checkStreamSize(
	key: string,
	body: PutBody | StreamBody,
	size: unknown,
	where: string,
): number | undefined {
	const streams = isStreamBody(body);
	if (size === undefined) {
		if (streams && !(body instanceof ReadableStream)) {
			throw new S3Error(
				'WRONG_OPTION',
				key,
				`an AsyncIterable body needs \`size\`, the number of bytes it will give (${where})`,
			);
		}
		return undefined;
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
	return size;
}

/** The stream the transfer reads, and the mismatch it found, if any. */
export interface Counted {
	body: ReadableStream<Uint8Array>;
	/** Set once the stream ended short or ran long; the transfer is then aborted. */
	failure(): S3Error | undefined;
}

/**
 * The source as a stream that gives exactly `size` bytes, pulled one chunk at
 * a time (so nothing is held beyond the chunk in flight), and that errors
 * with `SIZE_MISMATCH` when the source ends short or has more to give: the
 * extra chunk is never passed on. The source is cancelled then, and when the
 * transfer is.
 */
export function countedStream(
	source: StreamBody,
	size: number,
	key: string,
	where: string,
): Counted {
	let failure: S3Error | undefined;
	let sent = 0;
	const reader =
		source instanceof ReadableStream ? source.getReader() : undefined;
	const iterator = reader
		? undefined
		: (source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
	const next = async () =>
		reader ? reader.read() : (iterator as AsyncIterator<Uint8Array>).next();
	const stop = async (reason?: unknown): Promise<void> => {
		try {
			if (reader) await reader.cancel(reason);
			else await iterator?.return?.();
		} catch {
			// The source is being abandoned; its own failure changes nothing.
		}
	};
	const mismatch = (what: string) => {
		failure = new S3Error(
			'SIZE_MISMATCH',
			key,
			`the stream ${what} the declared size of ${size} bytes; the upload ` +
				`was aborted and nothing is stored (${where})`,
		);
		return failure;
	};
	const body = new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				const { done, value } = await next();
				if (done) {
					if (sent !== size) {
						const error = mismatch(`ended after ${sent} bytes, short of`);
						controller.error(error);
						return;
					}
					controller.close();
					return;
				}
				if (!ArrayBuffer.isView(value)) {
					await stop();
					const error = new S3Error(
						'WRONG_OPTION',
						key,
						`a streamed body gives bytes (Uint8Array chunks); got ${shapeOf(value)} (${where})`,
					);
					failure = error;
					controller.error(error);
					return;
				}
				if (sent + value.byteLength > size) {
					await stop();
					const error = mismatch('has more bytes than');
					controller.error(error);
					return;
				}
				sent += value.byteLength;
				controller.enqueue(value);
			},
			cancel: (reason) => stop(reason),
		},
		{ highWaterMark: 0 },
	);
	return { body, failure: () => failure };
}
