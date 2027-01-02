import type { S3Client } from 'bun';
import { contentMd5 } from './s3-request';

/** How long the signed URL of a PUT holds: it is used at once. */
const EXPIRES_IN = 900;

/** `fetch`'s network codes, under the names Bun's `S3Error` gives them. */
const NETWORK_CODES: Record<string, string> = {
	ECONNREFUSED: 'ConnectionRefused',
	ECONNRESET: 'ConnectionClosed',
};

/** Made new, with no `cause`: what `fetch` throws holds the signed URL. */
function failure(message: string, code: string): Error {
	return Object.assign(new Error(message), { name: 'S3Error', code });
}

function networkFailure(error: unknown): Error {
	const code = (error as { code?: unknown } | null)?.code;
	const known = typeof code === 'string' && /^\w+$/.test(code);
	return failure(
		's3 repository: a put got no answer from the store',
		known ? (NETWORK_CODES[code] ?? code) : 'UnknownError',
	);
}

async function refusal(response: Response): Promise<Error> {
	const answer = await response.text().catch(() => '');
	const code = /<Code>(\w+)<\/Code>/.exec(answer)?.[1] ?? 'UnknownError';
	return failure(
		`s3 repository: a put was refused: ${response.status} ${code}`,
		code,
	);
}

/** How much of a single PUT's body is handed to the connection at a time. */
const CHUNK = 256 * 1024;

/**
 * `body` as a stream that says how much of it was taken: a chunk is counted
 * when the next one is asked for, which the connection does only as it sends.
 * Bun 1.4 keeps the `Content-Length` set beside it, which S3 requires.
 */
function counted(
	body: Uint8Array,
	onProgress: (uploaded: number) => void,
): ReadableStream<Uint8Array> {
	let sent = 0;
	return new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				if (sent > 0) onProgress(sent);
				if (sent >= body.length) return controller.close();
				controller.enqueue(body.subarray(sent, sent + CHUNK));
				sent = Math.min(sent + CHUNK, body.length);
			},
		},
		{ highWaterMark: 0 },
	);
}

/**
 * One PUT of `file` under `key`, with its `Content-MD5`: a bucket with a
 * default Object Lock retention refuses one without, and Bun's
 * `S3Client.write` sends none. So `client` only signs the URL, and `fetch`
 * sends the request — once, as `write` does.
 *
 * With `onProgress`, the body is streamed, and counted as it goes.
 *
 * Aborting `signal` cancels the request, but not what the store may already
 * have: the key is then deleted, as a multipart upload's is.
 */
export async function putWhole(
	client: S3Client,
	key: string,
	file: string,
	options?: {
		signal?: AbortSignal | undefined;
		onProgress?: ((uploaded: number) => void) | undefined;
	},
): Promise<void> {
	const signal = options?.signal;
	const onProgress = options?.onProgress;
	const body = await Bun.file(file).bytes();
	signal?.throwIfAborted();
	const url = client.presign(key, { method: 'PUT', expiresIn: EXPIRES_IN });
	let response: Response;
	try {
		response = await fetch(url, {
			method: 'PUT',
			body: onProgress && body.length > 0 ? counted(body, onProgress) : body,
			headers: {
				'content-length': String(body.length),
				'content-md5': contentMd5(body),
				// By the key's extension, which is what `write` sends.
				'content-type': Bun.file(key).type,
			},
			// A redirect is a refusal: the signature is for this URL.
			redirect: 'manual',
			...(signal ? { signal } : {}),
		});
	} catch (error) {
		if (!signal?.aborted) throw networkFailure(error);
		await client.delete(key).catch(() => undefined);
		throw signal.reason;
	}
	if (!response.ok) throw await refusal(response);
	await response.body?.cancel();
}
