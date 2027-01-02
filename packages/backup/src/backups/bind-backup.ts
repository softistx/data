import type { BackupDefinition } from '../definition/define-backup';
import {
	type HiddenListing,
	type HiddenOptions,
	listHidden,
} from '../rotation/hidden/list';
import {
	type Unhidden,
	type UnhideOptions,
	unhideBackup,
} from '../rotation/hidden/unhide';
import {
	type HoldOptions,
	type HoldResult,
	holdBackup,
	unholdBackup,
} from '../rotation/holds';
import {
	type Pruned,
	type PruneOptions,
	pruneBackups,
} from '../rotation/prune';
import type { BackupSource, RestoreTarget } from '../source/types';
import { type BindBackupOptions, createContext } from './context';
import { createBackup } from './create';
import type { Created, CreateOptions } from './create-options';
import { type Listing, type ListOptions, listBackups } from './list';
import { type Restored, type RestoreOptions, restoreBackup } from './restore';
import { type Verified, type VerifyOptions, verifyBackup } from './verify';

/** A backup bound to its repositories and its recipients. */
export interface BoundBackup<Name extends string = string> {
	readonly definition: BackupDefinition<Name>;
	/** Repository names, in the order given. */
	readonly repositories: readonly string[];
	/**
	 * Reads every entry of `source` and stores a backup in every
	 * repository: a full one, or with `kind`, one that builds on an earlier
	 * one. Resolves once each one holds it; rejects with `PARTIAL` or
	 * `NOT_STORED` otherwise, listing each repository's outcome.
	 */
	create(source: BackupSource, options?: CreateOptions): Promise<Created>;
	/** The backups one repository holds. Needs no key. */
	list(options?: ListOptions): Promise<Listing>;
	/** Reads one backup back and checks it. Needs a key only to check the entries. */
	verify(id: string, options?: VerifyOptions): Promise<Verified>;
	/** Writes one backup's entries, or some of them, to `target`. */
	restore(
		id: string,
		target: RestoreTarget,
		options: RestoreOptions,
	): Promise<Restored>;
	/**
	 * Applies a retention policy to one repository, under the lock: keeps
	 * what `keep` names, removes the rest. Needs no key. `dryRun` says what
	 * would go, and why, and removes nothing.
	 */
	prune(options: PruneOptions): Promise<Pruned>;
	/**
	 * Puts a legal hold on one backup, in every repository that holds it
	 * (or `from` alone): `prune` never removes it there until `unhold`.
	 */
	hold(id: string, options?: HoldOptions): Promise<HoldResult>;
	/** Lifts a legal hold, in every repository (or `from` alone). */
	unhold(id: string, options?: HoldOptions): Promise<HoldResult>;
	/**
	 * The backups removed from one repository, or written over in it, that it
	 * can still give back.
	 * Needs a repository with `history`, and no key.
	 */
	listHidden(options?: HiddenOptions): Promise<HiddenListing>;
	/**
	 * Brings a removed or altered backup back, and every backup it builds on,
	 * under the lock. Needs a repository with `history`.
	 */
	unhide(id: string, options?: UnhideOptions): Promise<Unhidden>;
}

/**
 * Binds a definition to where it is kept and who can read it. Nothing is
 * read or written until a method is called; a repository list or a
 * recipient that could never work is a bare `TypeError` here.
 */
export function bindBackup<Name extends string>(
	definition: BackupDefinition<Name>,
	options: BindBackupOptions,
): BoundBackup<Name> {
	const ctx = createContext(definition, options);
	return {
		definition,
		repositories: ctx.repositories.map((repository) => repository.name),
		create: (source, createOptions) => createBackup(ctx, source, createOptions),
		list: (listOptions) => listBackups(ctx, listOptions),
		verify: (id, verifyOptions) => verifyBackup(ctx, id, verifyOptions),
		restore: (id, target, restoreOptions) =>
			restoreBackup(ctx, id, target, restoreOptions),
		prune: (pruneOptions) => pruneBackups(ctx, pruneOptions),
		hold: (id, holdOptions) => holdBackup(ctx, id, holdOptions),
		unhold: (id, holdOptions) => unholdBackup(ctx, id, holdOptions),
		listHidden: (hiddenOptions) => listHidden(ctx, hiddenOptions),
		unhide: (id, unhideOptions) => unhideBackup(ctx, id, unhideOptions),
	};
}
