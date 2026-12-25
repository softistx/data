import { createHash } from 'node:crypto';
import type { TestS3 } from '@softistx/s3/testing';

const refusal = (code: string): Response =>
	new Response(`<Error><Code>${code}</Code></Error>`, {
		status: 400,
		headers: { 'content-type': 'application/xml' },
	});

/**
 * A front for `server` that refuses a PUT without a valid `Content-MD5`, as
 * Amazon S3 and Backblaze B2 do on a bucket with a default Object Lock
 * retention, which SeaweedFS and MinIO do not. A part of a multipart upload
 * is let through: the real store takes one. `Host` is forwarded as it came,
 * so the signature still holds.
 */
export function md5RequiredS3(server: TestS3) {
	/** The key and `Content-Type` of every single PUT it let through. */
	const puts: { path: string; type: string | null }[] = [];
	const front = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		maxRequestBodySize: 256 * 1024 * 1024,
		async fetch(request) {
			const { pathname, search, searchParams } = new URL(request.url);
			const { method, headers } = request;
			const body =
				method === 'PUT' || method === 'POST'
					? await request.bytes()
					: undefined;
			if (method === 'PUT' && body && !searchParams.has('partNumber')) {
				const given = headers.get('content-md5');
				if (!given) return refusal('InvalidRequest');
				if (given !== createHash('md5').update(body).digest('base64')) {
					return refusal('BadDigest');
				}
				puts.push({ path: pathname, type: headers.get('content-type') });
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
		puts,
		stop: () => front.stop(true),
	};
}
