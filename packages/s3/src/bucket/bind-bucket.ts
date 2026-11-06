import { S3Client, type S3Options } from 'bun';
import type { BoundBucket } from './bound-bucket';
import { bucketContext, keyOf, parseKeyOf } from './context';
import { isWholeMs } from './operations/deadline';
import { listObjects } from './operations/list';
import { openObject } from './operations/open';
import {
	type PresignGetOptions,
	type PresignOptions,
	presignGetUrl,
	presignPutUrl,
} from './operations/presign';
import {
	type PresignedPost,
	type PresignPostOptions,
	presignPostForm,
} from './operations/presign-post';
import {
	objectExists,
	readBytes,
	readText,
	statObject,
} from './operations/reads';
import { sliceObject } from './operations/slice';
import { deleteObject, putObject } from './operations/writes';
import { shapeOf } from './shape';
import type { BucketDefinition, CallOptions } from './types';

/**
 * Bun's own `S3Options` without `bucket`, plus the bucket's default
 * `timeoutMs` for `put`, `bytes`, `slice`, `text`, `exists`, `stat`, `delete` and
 * `list`. A call's own `timeoutMs` wins. It never reaches the `S3Client`.
 * It bounds a whole `put`, an upload included: give a large one its own.
 */
export type BindOptions = Omit<S3Options, 'bucket'> &
	CallOptions & {
		/**
		 * The origin browsers reach the service at, when it is not `endpoint`
		 * (`https://media.example.com` in front of `http://minio:9000`).
		 * `presignGet`, `presignPut` and `presignPost` are signed for it; every
		 * other call goes to `endpoint`, so the server does not hairpin through
		 * the proxy. Left out, everything uses `endpoint`. It never reaches the
		 * `S3Client`. Anything that is not an absolute URL is a `TypeError`.
		 */
		publicEndpoint?: string | undefined;
	};

export type {
	BoundBucket,
	PresignedPost,
	PresignGetOptions,
	PresignOptions,
	PresignPostOptions,
};

/** An endpoint without trailing slashes, so `https://x/` equals `https://x`. */
const trimmed = (endpoint: string | undefined) => endpoint?.replace(/\/+$/, '');

/**
 * Binds a bucket definition to credentials.
 *
 * ```ts
 * const store = bindBucket(avatars, {
 * 	endpoint: process.env.S3_ENDPOINT,
 * 	accessKeyId: process.env.S3_KEY,
 * 	secretAccessKey: process.env.S3_SECRET,
 * });
 * await store.put({ userId: 'u1' }, png, { type: 'image/png' });
 * ```
 *
 * Given no options, Bun reads its own `S3_*` / `AWS_*` environment variables.
 *
 * Each bound bucket holds an `S3Client` of its own. S3 is stateless HTTP —
 * there is no connection to share, and nothing to close.
 */
export function bindBucket<P>(
	definition: BucketDefinition<P>,
	options: BindOptions = {},
): BoundBucket<P> {
	const { timeoutMs, publicEndpoint, ...clientOptions } = options;
	// Wiring, not a request: a bare `TypeError`, like the other definition-time
	// refusals. Only the per-call value, which can come from a request, is coded.
	if (timeoutMs !== undefined && !isWholeMs(timeoutMs)) {
		throw new TypeError(
			`bindBucket on "${definition.bucket}": timeoutMs is a whole number of ` +
				`milliseconds, 1 or more; got ${shapeOf(timeoutMs)}`,
		);
	}
	if (publicEndpoint !== undefined && !URL.canParse(publicEndpoint)) {
		throw new TypeError(
			`bindBucket on "${definition.bucket}": publicEndpoint is an absolute ` +
				`URL such as https://media.example.com; got ${shapeOf(publicEndpoint)}`,
		);
	}
	const deadline = timeoutMs;
	const client = new S3Client({ ...clientOptions, bucket: definition.bucket });
	// A presigned URL is bound to the host it was signed for, and the browser
	// opens it: it needs the public origin, while the server's own calls keep
	// the internal one.
	const presignClient =
		publicEndpoint === undefined ||
		trimmed(publicEndpoint) === trimmed(options.endpoint)
			? client
			: new S3Client({
					...clientOptions,
					endpoint: publicEndpoint,
					bucket: definition.bucket,
				});
	const context = bucketContext(
		client,
		definition,
		options.secretAccessKey,
		deadline,
		presignClient,
	);
	return {
		client,
		keyFor: (params) => keyOf(context, params),
		parseKey: (key) => parseKeyOf(context, key),
		file: (params) => client.file(keyOf(context, params)),
		put: (params, body, putOptions) =>
			putObject(context, params, body, putOptions),
		bytes: (params, callOptions) => readBytes(context, params, callOptions),
		slice: (params, range, callOptions) =>
			sliceObject(context, params, range, callOptions),
		open: (params, openOptions) => openObject(context, params, openOptions),
		text: (params, callOptions) => readText(context, params, callOptions),
		exists: (params, callOptions) => objectExists(context, params, callOptions),
		stat: (params, callOptions) => statObject(context, params, callOptions),
		delete: (params, callOptions) => deleteObject(context, params, callOptions),
		list: (listOptions) => listObjects(context, listOptions),
		presignGet: (params, presignOptions) =>
			presignGetUrl(context, params, presignOptions),
		presignPut: (params, presignOptions) =>
			presignPutUrl(context, params, presignOptions),
		presignPost: (params, postOptions) =>
			presignPostForm(context, params, postOptions),
	};
}
