import { createHash, createHmac } from 'node:crypto';

/** Where a signed request goes, and who signs it. */
export interface S3Target {
	/** The store's origin, such as `https://s3.example.com`. */
	endpoint: string;
	bucket: string;
	/** `us-east-1` by default. */
	region?: string | undefined;
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken?: string | undefined;
}

const sha256 = (data: string): string =>
	createHash('sha256').update(data).digest('hex');

const hmac = (key: string | Buffer, data: string): Buffer =>
	createHmac('sha256', key).update(data).digest();

/** RFC 3986, as SigV4 wants it: `encodeURIComponent` leaves `!'()*`. */
const encode = (text: string): string =>
	encodeURIComponent(text).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);

/** The `Content-MD5` header of `body`. */
export const contentMd5 = (body: Uint8Array): string =>
	createHash('md5').update(body).digest('base64');

/**
 * Refuses an endpoint this cannot sign for, rather than dropping part of it.
 * The message never repeats it: it could hold a credential.
 */
export function checkEndpoint(
	endpoint: string,
	what = 's3Repository: history.endpoint',
): URL {
	let url: URL | undefined;
	try {
		url = new URL(endpoint);
	} catch {
		url = undefined;
	}
	if (
		url?.pathname !== '/' ||
		url.search !== '' ||
		url.hash !== '' ||
		url.username !== '' ||
		url.password !== ''
	) {
		throw new TypeError(
			`${what} must be an origin, such as ` +
				'https://s3.example.com, with no path, query or credentials',
		);
	}
	return url;
}

/**
 * One path-style request, signed with SigV4 in its headers — for what Bun's
 * `S3Client` cannot ask: an object's versions. `key` is the object's, or
 * empty for the bucket itself. The body, if any, is not hashed into the
 * signature; TLS is what protects it. Its `Content-MD5` is sent and signed,
 * which a bucket with a default Object Lock retention asks of a PUT.
 */
export async function s3Request(
	target: S3Target,
	method: string,
	key: string,
	query: Record<string, string> = {},
	body?: Blob,
	signal?: AbortSignal,
): Promise<Response> {
	const region = target.region ?? 'us-east-1';
	const url = checkEndpoint(target.endpoint);
	const path = `/${[target.bucket, ...(key === '' ? [] : key.split('/'))]
		.map(encode)
		.join('/')}`;
	const search = Object.keys(query)
		.sort()
		.map((name) => `${encode(name)}=${encode(query[name] as string)}`)
		.join('&');
	const date = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
	const scope = `${date.slice(0, 8)}/${region}/s3/aws4_request`;
	const bytes = body ? await body.bytes() : undefined;
	const headers: Record<string, string> = {
		...(bytes ? { 'content-md5': contentMd5(bytes) } : {}),
		host: url.host,
		'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
		'x-amz-date': date,
		...(target.sessionToken
			? { 'x-amz-security-token': target.sessionToken }
			: {}),
	};
	const names = Object.keys(headers).sort();
	const canonical = [
		method,
		path,
		search,
		...names.map((name) => `${name}:${headers[name]}`),
		'',
		names.join(';'),
		'UNSIGNED-PAYLOAD',
	].join('\n');
	const signingKey = [date.slice(0, 8), region, 's3', 'aws4_request'].reduce<
		string | Buffer
	>((k, part) => hmac(k, part), `AWS4${target.secretAccessKey}`);
	const signature = hmac(
		signingKey,
		['AWS4-HMAC-SHA256', date, scope, sha256(canonical)].join('\n'),
	).toString('hex');
	return fetch(`${url.origin}${path}${search === '' ? '' : `?${search}`}`, {
		method,
		// A redirect is answered as a refusal: the signature is for this origin.
		redirect: 'manual',
		headers: {
			...headers,
			authorization: `AWS4-HMAC-SHA256 Credential=${target.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
		},
		...(bytes ? { body: bytes } : {}),
		...(signal ? { signal } : {}),
	});
}
