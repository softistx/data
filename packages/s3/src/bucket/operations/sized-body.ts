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
