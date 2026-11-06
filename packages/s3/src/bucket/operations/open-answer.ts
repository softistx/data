import { S3Error } from '../../errors/s3-error';
import { type BucketContext, callOf } from '../context';
import type { OpenedObject } from '../types';
import { failure, readFailure } from './fetch-object';
import { parseContentRange } from './open-range';
import { relay } from './open-relay';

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
 * `Content-Length` a `{ start, end? }` range is cut while streaming, and a
 * suffix, which needs the length, is refused.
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
		const [, from = '', to = ''] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? [];
		if (from === '') {
			await discard(response, cancel.signal);
			throw new S3Error(
				'RANGE_NOT_SATISFIABLE',
				key,
				`${callOf(context, 'open')}: the service ignored the range and gave no ` +
					'Content-Length, so a suffix range cannot be cut: the end of the ' +
					'object is not known',
			);
		}
		const start = Number(from);
		const length = to === '' ? undefined : Number(to) - start + 1;
		return {
			...common,
			stream: relay(key, response.body, cancel, start, length),
			size: undefined,
			contentLength: length,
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
export async function answer(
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
