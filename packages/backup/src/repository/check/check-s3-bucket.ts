import { isKeyPath } from '../keys';
import { checkEndpoint, type S3Target } from '../s3-request';
import { type Answer, type Ask, answerOf, asker, succeeded } from './ask';
import { retentionOf, versioningOf } from './settings';
import type {
	CheckS3BucketOptions,
	S3BucketCheck,
	S3BucketPoints,
	S3CheckAnswer,
	S3DeleteVersionAnswer,
} from './types';

/** No backup name starts with a dot, so no backup's keys meet this one. */
const PROBE = '.bucket-check';
const CONTENT = 'checkS3Bucket';

/** The codes by which a store says it does not know who is asking. */
const WRONG_KEY = new Set([
	'InvalidAccessKeyId',
	'SignatureDoesNotMatch',
	'InvalidToken',
	'ExpiredToken',
]);
const LOCKED = new Set(['InvalidRequest', 'ObjectLocked']);

/**
 * Asks a bucket whether it is set up for append-only backups: what
 * `s3Repository` with `appendOnly` relies on and never looks at. Run it when
 * the storage is configured, with the credentials the backup host will hold.
 *
 * It writes one small object at `<prefix>/.bucket-check`, tries to delete
 * that version by its id, then removes it as `prune` removes a backup. Where
 * the version is kept, a lifecycle rule on the prefix erases it later.
 *
 * Throws a `TypeError` for a `prefix` or an endpoint that could never work,
 * and rejects with the `signal`'s reason once it aborts.
 */
export async function checkS3Bucket(
	target: S3Target,
	options: CheckS3BucketOptions = {},
): Promise<S3BucketCheck> {
	const prefix = options.prefix ?? '';
	if (prefix !== '' && !isKeyPath(prefix)) {
		throw new TypeError(
			'checkS3Bucket: prefix must be a relative path of plain segments',
		);
	}
	checkEndpoint(target.endpoint, 'checkS3Bucket: endpoint');
	const key = prefix === '' ? PROBE : `${prefix}/${PROBE}`;
	const ask = asker(target, options.signal);
	// A read first: a store that creates a missing bucket on a write (SeaweedFS,
	// with admin keys) would answer the write as if it had been there.
	const status = unanswered(await listOf(ask, key));
	if (status) return { status };
	return { status: 'checked', ...(await points(ask, key)) };
}

/** Why nothing more can be asked, when the first request says so. */
function unanswered(
	answer: Answer,
): 'wrong-key' | 'no-bucket' | 'unreachable' | undefined {
	if (answer.status === 0) return 'unreachable';
	if (answer.code === 'NoSuchBucket') return 'no-bucket';
	return WRONG_KEY.has(answer.code ?? '') ? 'wrong-key' : undefined;
}

async function points(ask: Ask, key: string): Promise<S3BucketPoints> {
	const written = await ask('PUT', key, {}, new Blob([CONTENT]));
	const write = answerOf(written);
	const stored = write === 'ok';
	const read = stored ? await readBack(ask, key) : 'not-tried';
	const list = await listed(ask, key, stored);
	const versioning = await versioningOf(ask);
	const retention = await retentionOf(ask);
	// The version first: the delete with no id then hides whatever is left.
	const deleteVersion = stored
		? await deleteVersionOf(ask, key, written)
		: 'not-tried';
	const remove = stored ? answerOf(await ask('DELETE', key)) : 'not-tried';
	return {
		write,
		read,
		list,
		versioning,
		retention,
		remove,
		deleteVersion,
	};
}

async function readBack(ask: Ask, key: string): Promise<S3CheckAnswer> {
	const answer = await ask('GET', key);
	return answerOf(answer, answer.text === CONTENT);
}

function listOf(ask: Ask, key: string): Promise<Answer> {
	return ask('GET', '', {
		'list-type': '2',
		prefix: key,
		'max-keys': '1',
	});
}

/** The listing must hold the object, when there is one. */
async function listed(
	ask: Ask,
	key: string,
	stored: boolean,
): Promise<S3CheckAnswer> {
	const answer = await listOf(ask, key);
	return answerOf(
		answer,
		/<ListBucketResult[\s>]/.test(answer.text) &&
			(!stored || answer.text.includes(`<Key>${key}</Key>`)),
	);
}

async function deleteVersionOf(
	ask: Ask,
	key: string,
	written: Answer,
): Promise<S3DeleteVersionAnswer> {
	const versionId = written.headers.get('x-amz-version-id');
	// `null` is the version of a bucket whose versioning is suspended.
	if (!versionId || versionId === 'null') return 'not-tried';
	const answer = await ask('DELETE', key, { versionId });
	if (succeeded(answer)) return 'allowed';
	if (LOCKED.has(answer.code ?? '')) return 'locked';
	return answer.status === 403 ? 'denied' : 'failed';
}
