import type { TestS3 } from '@softistx/s3/testing';

/** What a front does to one upload, a single PUT or one part. */
export interface Upload {
	path: string;
	part: string | null;
}

/**
 * A front for `server` that can slow or hold an upload: `before` is awaited
 * with each PUT, once its body is in and before the store sees it. A PUT the
 * client cuts is recorded in `cut`.
 */
export function gatedS3(
	server: TestS3,
	before: (upload: Upload) => Promise<void>,
) {
	const cut: string[] = [];
	const front = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		idleTimeout: 0,
		maxRequestBodySize: 256 * 1024 * 1024,
		async fetch(request) {
			const { pathname, search, searchParams } = new URL(request.url);
			const { method, headers } = request;
			const body =
				method === 'PUT' || method === 'POST'
					? await request.bytes()
					: undefined;
			if (method === 'PUT') {
				request.signal.addEventListener('abort', () => cut.push(pathname));
				await before({ path: pathname, part: searchParams.get('partNumber') });
				if (request.signal.aborted) return new Response(null, { status: 499 });
			}
			return fetch(`${server.endpoint}${pathname}${search}`, {
				method,
				headers,
				redirect: 'manual',
				decompress: false,
				...(body ? { body } : {}),
			});
		},
	});
	return {
		endpoint: `http://127.0.0.1:${front.port}`,
		cut,
		stop: () => front.stop(true),
	};
}
