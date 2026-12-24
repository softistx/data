/**
 * How one thing tried on the bucket went: `refused` is the store saying these
 * credentials may not (HTTP 403), `failed` any other answer or none, and
 * `not-tried` that what it needs did not happen.
 */
export type S3CheckAnswer = 'ok' | 'refused' | 'failed' | 'not-tried';

/**
 * What deleting the version just written, by its id, answered.
 *
 * - `locked`: refused, and the store said the object is locked.
 * - `denied`: refused as `AccessDenied`. Some stores answer this for a lock
 *   too, so it does not say which of the two held.
 * - `allowed`: the version is destroyed. It is **not protected**.
 * - `not-tried`: nothing was written, or the store gave no version id.
 */
export type S3DeleteVersionAnswer =
	'locked' | 'denied' | 'allowed' | 'failed' | 'not-tried';

/**
 * `off` covers suspended versioning. `not-allowed`: these credentials may not
 * read the setting, which says nothing about it.
 */
export type S3Versioning = 'on' | 'off' | 'not-allowed' | 'failed';

/** The default Object Lock retention of the bucket. */
export type S3DefaultRetention =
	| {
			state: 'on';
			mode: 'governance' | 'compliance';
			duration: { unit: 'days' | 'years'; count: number };
	  }
	| { state: 'off' | 'not-allowed' | 'failed' };

/** Each point of a bucket that could be asked, answered on its own. */
export interface S3BucketPoints {
	write: S3CheckAnswer;
	/** `ok` only when the bytes read are the bytes written. */
	read: S3CheckAnswer;
	list: S3CheckAnswer;
	versioning: S3Versioning;
	retention: S3DefaultRetention;
	/** Removing the object as `prune` removes a backup: with no version id. */
	remove: S3CheckAnswer;
	deleteVersion: S3DeleteVersionAnswer;
}

/**
 * What `checkS3Bucket` found. Closed values only: nothing of the store's own
 * words, no key and no endpoint.
 */
export type S3BucketCheck =
	| { status: 'wrong-key' | 'no-bucket' | 'unreachable' }
	| ({ status: 'checked' } & S3BucketPoints);

export interface CheckS3BucketOptions {
	/** The `prefix` the repository will use. None by default. */
	prefix?: string | undefined;
	/** Ends the call: it then rejects with the signal's `reason`. */
	signal?: AbortSignal | undefined;
}
