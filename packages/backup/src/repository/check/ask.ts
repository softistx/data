import { type S3Target, s3Request } from '../s3-request';
import type { S3CheckAnswer } from './types';

/** One answer of the store, read whole. `status` is 0 when none came. */
export interface Answer {
	status: number;
	/** The store's error code. Compared here, never handed to the caller. */
	code: string | undefined;
	text: string;
	headers: Headers;
}

export type Ask = (
	method: string,
	key: string,
	query?: Record<string, string>,
	body?: Blob,
) => Promise<Answer>;

/** Signed requests to `target` that only reject when `signal` aborts. */
export function asker(target: S3Target, signal: AbortSignal | undefined): Ask {
	return async (method, key, query = {}, body) => {
		signal?.throwIfAborted();
		try {
			const response = await s3Request(
				target,
				method,
				key,
				query,
				body,
				signal,
			);
			const text = await response.text();
			const { status, headers } = response;
			const code = response.ok
				? undefined
				: /<Code>([^<]*)<\/Code>/.exec(text)?.[1];
			return { status, code, text, headers };
		} catch {
			signal?.throwIfAborted();
			return { status: 0, code: undefined, text: '', headers: new Headers() };
		}
	};
}

export const succeeded = (answer: Answer): boolean =>
	answer.status >= 200 && answer.status < 300;

/** `ok` when the store did it and `held` agrees with what it answered. */
export function answerOf(answer: Answer, held = true): S3CheckAnswer {
	if (answer.status === 403) return 'refused';
	return succeeded(answer) && held ? 'ok' : 'failed';
}
