import { S3Error } from '../../errors/s3-error';
import { type BucketContext, callOf, keyOf } from '../context';
import { shapeOf } from '../shape';
import type { OpenedObject, OpenOptions, OpenRange } from '../types';
import { deadlineOf, withDeadline } from './deadline';
import { BUN_CODES, failure, s3Error } from './fetch-object';

const isOffset = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The `Range` header for a range, after refusing one that is not whole numbers. */
function rangeHeader<P>(
	context: BucketContext<P>,
	key: string,
	range: OpenRange,
): string {
	const bad = (what: string) =>
		new S3Error(
			'WRONG_OPTION',
			key,
			`range is { start, end? } with 0 <= start < end, or { suffix } with ` +
				`suffix >= 1, as whole numbers; ${what} (${callOf(context, 'open')})`,
		);
	const given = (range ?? {}) as {
		start?: unknown;
		end?: unknown;
		suffix?: unknown;
	};
	if ('suffix' in given) {
		if (!isOffset(given.suffix) || given.suffix < 1) {
			throw bad(`got suffix ${shapeOf(given.suffix)}`);
		}
		return `bytes=-${given.suffix}`;
	}
	const { start, end } = given;
	if (
		!isOffset(start) ||
		(end !== undefined && (!isOffset(end) || end <= start))
	) {
		throw bad(`got start ${shapeOf(start)}, end ${shapeOf(end)}`);
	}
	return `bytes=${start}-${end === undefined ? '' : end - 1}`;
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
 * The response body, re-exposed so that a failure reading it is rethrown as
 * the runtime's connection errors carry the signed URL in their `path`, and
 * cancelling it aborts the request. `skip`/`take` cut a body from a service
 * that answered a range with the whole object.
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
				const code = (reason as { code?: unknown }).code;
				controller.error(
					s3Error(
						(typeof code === 'string' && BUN_CODES[code]) || 'ConnectionClosed',
						key,
						'an unexpected error has occurred',
					),
				);
			}
		},
		cancel: async (reason) => {
			cancel.abort();
			await reader?.cancel(reason).catch(() => undefined);
		},
	});
}

/** GET up to the response headers, then hands the body on as a stream. */
async function request<P>(
	context: BucketContext<P>,
	key: string,
	range: string | undefined,
	signal: AbortSignal,
	cancel: AbortController,
): Promise<OpenedObject | undefined> {
	const url = context.client.presign(key, { method: 'GET', expiresIn: 60 });
	let response: Response;
	try {
		response = await fetch(url, {
			method: 'GET',
			signal,
			...(range ? { headers: { Range: range } } : {}),
		});
	} catch (reason) {
		if (signal.aborted) throw reason;
		const code = (reason as { code?: unknown }).code;
		throw s3Error(
			(typeof code === 'string' && BUN_CODES[code]) || 'ConnectionClosed',
			key,
			'an unexpected error has occurred',
		);
	}
	const { headers, status } = response;
	if (status === 416) {
		await response.body?.cancel();
		const size = /^bytes \*\/(\d+)$/.exec(
			headers.get('content-range') ?? '',
		)?.[1];
		throw new S3Error(
			'RANGE_NOT_SATISFIABLE',
			key,
			`${callOf(context, 'open')}: the range starts at or past the end of the object` +
				(size === undefined ? '' : ` (${size} bytes)`),
			size === undefined ? undefined : Number(size),
		);
	}
	if (!response.ok) {
		const text = new Uint8Array(await response.arrayBuffer());
		const error = failure({ status, ok: false, headers, body: text }, key);
		if ((error as { code?: string }).code === 'NoSuchKey') return undefined;
		throw error;
	}
	const length = Number(headers.get('content-length') ?? Number.NaN);
	const modified = headers.get('last-modified');
	const common = {
		contentType: headers.get('content-type') ?? undefined,
		etag: headers.get('etag') ?? undefined,
		lastModified: modified === null ? undefined : new Date(modified),
	};
	const partial =
		status === 206
			? parseContentRange(headers.get('content-range'))
			: undefined;
	if (partial) {
		return {
			...common,
			stream: relay(key, response.body, cancel),
			size: partial.total,
			contentLength: partial.last - partial.first + 1,
			contentRange: headers.get('content-range') ?? undefined,
		};
	}
	if (range === undefined) {
		return {
			...common,
			stream: relay(key, response.body, cancel),
			size: length,
			contentLength: length,
			contentRange: undefined,
		};
	}
	// A service that ignores Range and answers 200 with the whole object:
	// the range is cut here, so the caller gets 206 semantics regardless.
	const [, from = '', to = ''] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? [];
	const first = from === '' ? Math.max(0, length - Number(to)) : Number(from);
	const last =
		from === '' || to === '' ? length - 1 : Math.min(Number(to), length - 1);
	if (first >= length) {
		await response.body?.cancel();
		throw new S3Error(
			'RANGE_NOT_SATISFIABLE',
			key,
			`${callOf(context, 'open')}: the range starts at or past the end of the object (${length} bytes)`,
			length,
		);
	}
	return {
		...common,
		stream: relay(key, response.body, cancel, first, last - first + 1),
		size: length,
		contentLength: last - first + 1,
		contentRange: `bytes ${first}-${last}/${length}`,
	};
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
	try {
		if (timeoutMs === undefined) {
			return await request(context, key, range, cancel.signal, cancel);
		}
		// The timer stops when `request` returns, that is at the headers.
		return await withDeadline(context, key, 'open', timeoutMs, (signal) =>
			request(
				context,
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
