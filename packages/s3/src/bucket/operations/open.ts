import { S3Error } from '../../errors/s3-error';
import { type BucketContext, callOf, keyOf } from '../context';
import { shapeOf } from '../shape';
import type { OpenedObject, OpenOptions } from '../types';
import { deadlineOf, withDeadline } from './deadline';
import { BUN_CODES, failure, s3Error } from './fetch-object';

const isOffset = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The `Range` header for a range, after refusing one that is not whole numbers. */
function rangeHeader<P>(
	context: BucketContext<P>,
	key: string,
	range: unknown,
): string {
	const bad = (what: string) =>
		new S3Error(
			'WRONG_OPTION',
			key,
			`range is { start, end? } with 0 <= start < end, or { suffix } with ` +
				`suffix >= 1, as whole numbers; ${what} (${callOf(context, 'open')})`,
		);
	if (typeof range !== 'object' || range === null || Array.isArray(range)) {
		throw bad(`got ${shapeOf(range)}`);
	}
	const { start, end, suffix } = range as {
		start?: unknown;
		end?: unknown;
		suffix?: unknown;
	};
	if (suffix !== undefined) {
		if (start !== undefined || end !== undefined) {
			throw bad('got a suffix together with a start or an end');
		}
		if (!isOffset(suffix) || suffix < 1) {
			throw bad(`got suffix ${shapeOf(suffix)}`);
		}
		return `bytes=-${suffix}`;
	}
	if (
		!isOffset(start) ||
		(end !== undefined && (!isOffset(end) || end <= start))
	) {
		throw bad(`got start ${shapeOf(start)}, end ${shapeOf(end)}`);
	}
	return `bytes=${start}-${end === undefined ? '' : end - 1}`;
}

/**
 * What a failed connection or a failed body read becomes. The runtime's
 * errors carry the signed URL in their `path`, so nothing of them is kept:
 * the shape Bun gives the same failure, with the key.
 */
function readFailure(reason: unknown, key: string): Error {
	const code = (reason as { code?: unknown } | null)?.code;
	return s3Error(
		(typeof code === 'string' && BUN_CODES[code]) || 'ConnectionClosed',
		key,
		'an unexpected error has occurred',
	);
}

/** `bytes a-b/total` to its three numbers, or `undefined`. */
function parseContentRange(header: string | null) {
	const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header ?? '');
	if (!match) return undefined;
	return {
		first: Number(match[1]),
		last: Number(match[2]),
		total: Number(match[3]),
	};
}

/**
 * The response body, re-exposed so that a failure reading it is rethrown
 * without the signed URL, and cancelling it aborts the request. `skip` and
 * `take` cut a body from a service that answered a range with the whole
 * object.
 */
function relay(
	key: string,
	body: ReadableStream<Uint8Array> | null,
	cancel: AbortController,
	skip = 0,
	take = Number.POSITIVE_INFINITY,
): ReadableStream<Uint8Array> {
	const reader = body?.getReader();
	let toSkip = skip;
	let toTake = take;
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (!reader || toTake <= 0) {
				controller.close();
				cancel.abort();
				return;
			}
			try {
				for (;;) {
					const next = await reader.read();
					if (next.done) return controller.close();
					let chunk = next.value;
					if (toSkip > 0) {
						const dropped = Math.min(toSkip, chunk.length);
						toSkip -= dropped;
						chunk = chunk.subarray(dropped);
					}
					if (chunk.length === 0) continue;
					if (chunk.length > toTake) chunk = chunk.subarray(0, toTake);
					toTake -= chunk.length;
					controller.enqueue(chunk);
					if (toTake <= 0) cancel.abort();
					return;
				}
			} catch (reason) {
				if (cancel.signal.aborted && toTake <= 0) return controller.close();
				controller.error(readFailure(reason, key));
			}
		},
		cancel: async (reason) => {
			cancel.abort();
			await reader?.cancel(reason).catch(() => undefined);
		},
	});
}

/**
 * GET up to the response headers. `decompress: false`: the bytes are the
 * ones stored, whatever `Content-Encoding` they were stored with, and
 * `contentLength` and `Content-Range` count those bytes.
 */
async function send(
	context: BucketContext<unknown>,
	key: string,
	range: string | undefined,
	signal: AbortSignal,
): Promise<Response> {
	const url = context.client.presign(key, { method: 'GET', expiresIn: 60 });
	try {
		return await fetch(url, {
			method: 'GET',
			signal,
			decompress: false,
			...(range ? { headers: { Range: range } } : {}),
		});
	} catch (reason) {
		if (signal.aborted) throw reason;
		throw readFailure(reason, key);
	}
}

/** Drops the body of a response that is not going to be read. */
async function discard(response: Response, signal: AbortSignal) {
	try {
		await response.body?.cancel();
	} catch (reason) {
		if (signal.aborted) throw reason;
		// The body is not wanted: a failure closing it changes nothing.
	}
}

function unsatisfiable(
	context: BucketContext<unknown>,
	key: string,
	objectSize: number | undefined,
): S3Error {
	return new S3Error(
		'RANGE_NOT_SATISFIABLE',
		key,
		`${callOf(context, 'open')}: the range starts at or past the end of the object` +
			(objectSize === undefined ? '' : ` (${objectSize} bytes)`),
		{ ...(objectSize === undefined ? {} : { objectSize }) },
	);
}

/** A non-2xx answer: `undefined` for a missing object, else a thrown error. */
async function refuse(
	context: BucketContext<unknown>,
	key: string,
	response: Response,
	signal: AbortSignal,
): Promise<undefined> {
	const { headers, status } = response;
	if (status === 416) {
		await discard(response, signal);
		const size = /^bytes \*\/(\d+)$/.exec(
			headers.get('content-range') ?? '',
		)?.[1];
		throw unsatisfiable(
			context,
			key,
			size === undefined ? undefined : Number(size),
		);
	}
	let body: Uint8Array;
	try {
		body = new Uint8Array(await response.arrayBuffer());
	} catch (reason) {
		if (signal.aborted) throw reason;
		throw readFailure(reason, key);
	}
	const error = failure({ status, ok: false, headers, body }, key);
	if ((error as { code?: string }).code === 'NoSuchKey') return undefined;
	throw error;
}

/** The whole-number header `name`, or `undefined` when absent or not one. */
function numberHeader(headers: Headers, name: string): number | undefined {
	const value = headers.get(name);
	return value !== null && /^\d+$/.test(value) ? Number(value) : undefined;
}

/** What the headers say about the object, whatever the status. */
function described(headers: Headers) {
	const modified = headers.get('last-modified');
	const date = modified === null ? undefined : new Date(modified);
	return {
		contentType: headers.get('content-type') ?? undefined,
		contentEncoding: headers.get('content-encoding') ?? undefined,
		contentDisposition: headers.get('content-disposition') ?? undefined,
		cacheControl: headers.get('cache-control') ?? undefined,
		eTag: headers.get('etag') ?? undefined,
		lastModified: date && !Number.isNaN(date.getTime()) ? date : undefined,
	};
}

/**
 * A service that ignores `Range` and answers 200 with the whole object: the
 * range is cut here, so the caller gets 206 semantics regardless. With no
 * `Content-Length` there is nothing to cut against, and the body goes
 * through as it is.
 */
async function cutLocally(
	context: BucketContext<unknown>,
	key: string,
	range: string,
	response: Response,
	cancel: AbortController,
): Promise<OpenedObject> {
	const size = numberHeader(response.headers, 'content-length');
	const common = described(response.headers);
	if (size === undefined) {
		return {
			...common,
			stream: relay(key, response.body, cancel),
			size: undefined,
			contentLength: undefined,
			contentRange: undefined,
		};
	}
	const [, from = '', to = ''] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? [];
	const first = from === '' ? Math.max(0, size - Number(to)) : Number(from);
	const last =
		from === '' || to === '' ? size - 1 : Math.min(Number(to), size - 1);
	if (first >= size) {
		await discard(response, cancel.signal);
		throw unsatisfiable(context, key, size);
	}
	return {
		...common,
		stream: relay(key, response.body, cancel, first, last - first + 1),
		size,
		contentLength: last - first + 1,
		contentRange: `bytes ${first}-${last}/${size}`,
	};
}

/** Turns an answer with headers into the opened object (or a refusal). */
async function answer(
	context: BucketContext<unknown>,
	key: string,
	range: string | undefined,
	response: Response,
	signal: AbortSignal,
	cancel: AbortController,
): Promise<OpenedObject | undefined> {
	const { headers, status } = response;
	if (!response.ok) return refuse(context, key, response, signal);
	const common = described(headers);
	const length = numberHeader(headers, 'content-length');
	const stream = () => relay(key, response.body, cancel);
	if (status === 206) {
		const parsed = parseContentRange(headers.get('content-range'));
		return {
			...common,
			stream: stream(),
			size: parsed?.total,
			contentLength: parsed ? parsed.last - parsed.first + 1 : length,
			contentRange: headers.get('content-range') ?? undefined,
		};
	}
	if (range === undefined) {
		return {
			...common,
			stream: stream(),
			size: length,
			contentLength: length,
			contentRange: undefined,
		};
	}
	return cutLocally(context, key, range, response, cancel);
}

async function request(
	context: BucketContext<unknown>,
	key: string,
	range: string | undefined,
	signal: AbortSignal,
	cancel: AbortController,
): Promise<OpenedObject | undefined> {
	const response = await send(context, key, range, signal);
	return answer(context, key, range, response, signal, cancel);
}

export async function openObject<P>(
	context: BucketContext<P>,
	params: P,
	options?: OpenOptions,
): Promise<OpenedObject | undefined> {
	const key = keyOf(context, params);
	const range =
		options?.range === undefined
			? undefined
			: rangeHeader(context, key, options.range);
	const timeoutMs = deadlineOf(context, key, 'open', options);
	const cancel = new AbortController();
	const bare = context as BucketContext<unknown>;
	try {
		if (timeoutMs === undefined) {
			return await request(bare, key, range, cancel.signal, cancel);
		}
		// The timer stops when `request` returns, that is at the headers.
		return await withDeadline(context, key, 'open', timeoutMs, (signal) =>
			request(
				bare,
				key,
				range,
				AbortSignal.any([signal, cancel.signal]),
				cancel,
			),
		);
	} catch (reason) {
		cancel.abort();
		throw reason;
	}
}
