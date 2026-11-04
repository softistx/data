import { S3Error } from '../../errors/s3-error';
import { type BucketContext, callOf, keyOf } from '../context';
import { shapeOf } from '../shape';
import type { ByteRange, CallOptions } from '../types';
import { deadlineOf, withDeadline } from './deadline';
import { getRange, headObject } from './fetch-object';

const isOffset = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Refuses a range that is not whole numbers with `0 <= start <= end`. */
function checkRange<P>(
	context: BucketContext<P>,
	key: string,
	range: ByteRange,
): void {
	const { start, end } = (range ?? {}) as Partial<ByteRange>;
	if (!isOffset(start) || !isOffset(end) || end < start) {
		throw new S3Error(
			'WRONG_OPTION',
			key,
			`range is { start, end } as whole numbers with 0 <= start <= end; ` +
				`got start ${shapeOf(start)}, end ${shapeOf(end)} (${callOf(context, 'slice')})`,
		);
	}
}

const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
	new ReadableStream({
		start(controller) {
			if (bytes.length > 0) controller.enqueue(bytes);
			controller.close();
		},
	});

/**
 * Bun's lazy stream fails on first read when the object is missing, so the
 * first chunk is read here: `undefined` for `NoSuchKey`, otherwise a stream
 * that replays that chunk and carries on.
 */
async function bunSlice<P>(
	context: BucketContext<P>,
	key: string,
	{ start, end }: ByteRange,
): Promise<ReadableStream<Uint8Array> | undefined> {
	const file = context.client.file(key);
	if (start === end)
		return (await file.exists()) ? streamOf(new Uint8Array()) : undefined;
	const reader = file.slice(start, end).stream().getReader();
	let first: Awaited<ReturnType<typeof reader.read>>;
	try {
		first = await reader.read();
	} catch (reason) {
		const { code } = reason as { code?: unknown };
		if (code === 'NoSuchKey') return undefined;
		// The service refuses a start at or past the end: nothing to read.
		if (code === 'InvalidRange') return streamOf(new Uint8Array());
		throw reason;
	}
	return new ReadableStream<Uint8Array>({
		start(controller) {
			if (first.done) controller.close();
			else controller.enqueue(first.value);
		},
		async pull(controller) {
			if (first.done) return;
			const next = await reader.read();
			if (next.done) controller.close();
			else controller.enqueue(next.value);
		},
		cancel: (reason) => reader.cancel(reason),
	});
}

export async function sliceObject<P>(
	context: BucketContext<P>,
	params: P,
	range: ByteRange,
	options?: CallOptions,
): Promise<ReadableStream<Uint8Array> | undefined> {
	const key = keyOf(context, params);
	checkRange(context, key, range);
	const timeoutMs = deadlineOf(context, key, 'slice', options);
	if (timeoutMs === undefined) return bunSlice(context, key, range);
	return withDeadline(context, key, 'slice', timeoutMs, async (signal) => {
		if (range.start === range.end) {
			return (
				(await headObject(context, key, signal)) && streamOf(new Uint8Array())
			);
		}
		const bytes = await getRange(context, key, range, signal);
		return bytes && streamOf(bytes);
	});
}
