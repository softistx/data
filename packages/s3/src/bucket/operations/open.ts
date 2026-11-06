import type { BucketContext } from '../context';
import { keyOf } from '../context';
import type { OpenedObject, OpenOptions } from '../types';
import { deadlineOf, withDeadline } from './deadline';
import { readFailure } from './fetch-object';
import { answer } from './open-answer';
import { rangeHeader } from './open-range';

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
