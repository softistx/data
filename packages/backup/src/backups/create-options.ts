import type { RepositoryOutcome } from '../errors/backup-error';
import type { BackupKind } from '../format/manifest';
import type { CreateProgress } from './progress';

type Kind =
	| { kind?: 'full' | undefined }
	| {
			/**
			 * `incremental` builds on the newest backup, `differential` on the
			 * newest full one: each stores only the entries that changed since,
			 * and points to the others.
			 */
			kind: 'incremental' | 'differential';
			/** The age secret keys to read the catalog of the backup built on. */
			identities: readonly string[];
			/** Where to look for the backup to build on. The first repository by default. */
			from?: string | undefined;
	  };

/**
 * What `create` stores: a full backup by default, or one that builds on
 * an earlier one — which needs a key, to read what that one recorded.
 */
export type CreateOptions = Kind & {
	/**
	 * Ends the call with `ABORTED`, even while a source or a repository does
	 * not answer. Before the manifest is put, no backup is listed. Once it is
	 * being put, the call ends as it would have when any repository confirms
	 * it; when none does, the manifest is removed, and where that removal is
	 * refused, fails or comes after the lock's lease, a whole backup stays
	 * listed: look for the error's `id` in `list()`.
	 */
	signal?: AbortSignal | undefined;
	/**
	 * Told how far the call has got, each time it advances: bytes read from
	 * the source, bytes the repositories accepted. Restart a timer on each
	 * call and abort `signal` when it fires, and a backup that stalled is
	 * told from one that is only slow. It may be called very often. An
	 * error it throws is a warning, never a failed backup.
	 */
	onProgress?: ((progress: CreateProgress) => void) | undefined;
};

/** What `create` stored. */
export interface Created {
	id: string;
	createdAt: Date;
	kind: BackupKind;
	/** The backup it builds on: `null` for a full one. */
	parent: string | null;
	/** How many entries it holds — stored in it, or pointing to its chain. */
	entries: number;
	/** How many of them point to an object of the backup built on. */
	reused: number;
	/** The bytes of its entries, as the source gave them. */
	size: number;
	/** The bytes each repository holds for it, manifest apart. */
	storedSize: number;
	/** Whether its manifest was signed: `signing` was given to `bindBackup`. */
	signed: boolean;
	/** Every repository's outcome: all `stored: true`, or `create` threw. */
	outcomes: RepositoryOutcome[];
}
