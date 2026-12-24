import type { BackupError } from '../../errors/backup-error';
import type { Manifest } from '../../format/manifest';
import type { ObjectVersion } from '../../repository/types';

/**
 * One manifest a backup could be: it reads, it is this backup's, and where
 * keys are trusted one of them signed it. Its objects may not all be there.
 */
export interface Candidate {
	/** Every version of `manifest.json` with these bytes, oldest first. */
	versions: [ObjectVersion, ...ObjectVersion[]];
	digest: string;
	manifest: Manifest;
	/** The signature to keep beside it, if one can be told. */
	signature: ObjectVersion | undefined;
	/**
	 * With no trusted key, the signatures written differ: nothing says which
	 * one signs this manifest, so none is chosen.
	 */
	unsettled: boolean;
	/** For each object's key, the version that holds what the manifest says. */
	picks: Map<string, ObjectVersion>;
	/** Why it cannot be written back: an object it names is not there. */
	missing: BackupError | undefined;
}

export interface Evaluation {
	/** Every distinct manifest, oldest first. */
	candidates: Candidate[];
	/** Every version of `manifest.json`, readable or not, oldest first. */
	versions: ObjectVersion[];
	/** Why the oldest version that is no candidate, or not whole, is not. */
	refusal: BackupError | undefined;
}
