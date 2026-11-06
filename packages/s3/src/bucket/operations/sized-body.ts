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
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	let iterator: AsyncIterator<Uint8Array> | undefined;
	try {
		if (source instanceof ReadableStream) reader = source.getReader();
		else iterator = source[Symbol.asyncIterator]();
	} catch (reason) {
		// A locked stream, or an iterable that cannot start: the source's fault.
		throw sourceFailed(key, where, 0, 'could not be read', reason);
	}
	const state: CountState = {
		reader,
		iterator,
		key,
		where,
		size,
		sent: 0,
		ahead: undefined,
		failure: undefined,
		watch,
	};
	const body = new ReadableStream<Uint8Array>(
		{
			pull: (controller) => pullStep(state, controller),
			cancel: (reason) => stopSource(state, reason),
		},
		{ highWaterMark: 0 },
	);
	return { body, failure: () => state.failure };
}

/** What a counted transfer knows: data only, the steps below act on it. */
interface CountState {
	readonly reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	readonly iterator: AsyncIterator<Uint8Array> | undefined;
	readonly key: string;
	readonly where: string;
	readonly size: number;
	readonly watch: (waiting: boolean) => void;
	sent: number;
	/** The read made after the last chunk, to learn whether the source is done. */
	ahead: Read | undefined;
	failure: S3Error | undefined;
}

function mismatch(
	key: string,
	where: string,
	size: number,
	what: string,
): S3Error {
	return new S3Error(
		'SIZE_MISMATCH',
		key,
		`the stream ${what} the declared size of ${size} bytes; the upload ` +
			`was aborted and nothing is stored (${where})`,
	);
}

function sourceFailed(
	key: string,
	where: string,
	sent: number,
	what: string,
	cause?: unknown,
): S3Error {
	return new S3Error(
		'SOURCE_FAILED',
		key,
		`the stream ${what} after ${sent} bytes; the upload was aborted and ` +
			`nothing is stored (${where})`,
		{ cause },
	);
}

/** Never awaited: a source that is stuck must not hold the transfer's end. */
function stopSource(state: CountState, reason?: unknown): void {
	try {
		const ended = state.reader
			? state.reader.cancel(reason)
			: state.iterator?.return?.();
		void Promise.resolve(ended).catch(() => {});
	} catch {
		// The source is being abandoned; its own failure changes nothing.
	}
}

/** The next chunk with bytes in it, or `done`. Empty chunks are skipped. */
async function readChunk(state: CountState): Promise<Read> {
	for (;;) {
		const step = state.reader
			? await state.reader.read()
			: await state.iterator?.next();
		if (!step || step.done) return { done: true };
		if (!(step.value instanceof Uint8Array)) {
			throw sourceFailed(
				state.key,
				state.where,
				state.sent,
				`gave ${shapeOf(step.value)}, not bytes`,
			);
		}
		if (step.value.byteLength > 0) return { done: false, value: step.value };
	}
}

/** One pull of the transfer: a chunk to the service, or its end, or a failure. */
async function pullStep(
	state: CountState,
	controller: ReadableStreamDefaultController<Uint8Array>,
): Promise<void> {
	const { key, where, size, watch } = state;
	watch(true);
	try {
		const current = state.ahead ?? (await readChunk(state));
		state.ahead = undefined;
		if (current.done) {
			if (state.sent !== size) {
				throw mismatch(
					key,
					where,
					size,
					`ended after ${state.sent} bytes, short of`,
				);
			}
			controller.close();
			// Only the service's answer is left to wait for.
			watch(true);
			return;
		}
		state.sent += current.value.byteLength;
		if (state.sent > size)
			throw mismatch(key, where, size, 'has more bytes than');
		if (state.sent === size) {
			// The last chunk waits for the source to say it is done.
			state.ahead = await readChunk(state);
			if (!state.ahead.done) {
				throw mismatch(key, where, size, 'has more bytes than');
			}
		}
		controller.enqueue(current.value);
		// Waiting for the service to take it and ask for the next.
		watch(true);
	} catch (reason) {
		const error =
			reason instanceof S3Error
				? reason
				: sourceFailed(key, where, state.sent, 'failed', reason);
		state.failure = error;
		stopSource(state);
		controller.error(error);
	}
}
