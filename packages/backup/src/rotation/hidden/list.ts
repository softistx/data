import { type BackupContext, keyOf, repositoryOf } from '../../backups/context';
import { MANIFEST, SIGNATURE } from '../../backups/read';
import { isBackupId } from '../../format/ids';
import type { BackupKind, Manifest } from '../../format/manifest';
import { type Candidate, createReader } from './candidates';
import {
	diverged,
	historyOf,
	type KeyState,
	sameContent,
	statesOf,
	visible,
} from './states';

export interface HiddenOptions {
	/** The repository to read, by name. The first one by default. */
	from?: string | undefined;
}

interface Found {
	id: string;
	createdAt: Date;
	kind: BackupKind;
	parent: string | null;
	storedSize: number;
}

/** A backup that was removed and whose versions the store still keeps. */
export interface HiddenBackup extends Found {
	/** When it was removed. */
	hiddenAt: Date;
}

/** A backup still listed, but no longer what was written. */
export interface AlteredBackup extends Found {
	/** When the newest of the differing writes or markers was made. */
	alteredAt: Date;
}

export interface HiddenListing {
	repository: string;
	/** Removed, and `unhide` can bring them back. Oldest first. */
	backups: HiddenBackup[];
	/** Written over or partly hidden, and `unhide` can repair them. Oldest first. */
	altered: AlteredBackup[];
	/** Removed or altered ids of which no version is whole. */
	unreadable: string[];
}

/** The keys under each backup's folder, by id. */
function byBackup(
	ctx: BackupContext,
	states: ReadonlyMap<string, KeyState>,
): [string, KeyState[]][] {
	const ids = new Map<string, KeyState[]>();
	for (const [key, state] of states) {
		const [id, , ...rest] = key.slice(ctx.backup.length + 1).split('/');
		if (rest.length > 0 || !isBackupId(id)) continue;
		const keys = ids.get(id) ?? [];
		keys.push(state);
		ids.set(id, keys);
	}
	return [...ids].sort(([a], [b]) => (a < b ? -1 : 1));
}

function found(id: string, manifest: Manifest): Found {
	return {
		id,
		createdAt: new Date(manifest.createdAt),
		kind: manifest.kind,
		parent: manifest.parent,
		storedSize: [manifest.catalog, ...manifest.objects].reduce(
			(sum, object) => sum + object.size,
			0,
		),
	};
}

/** Whether what a reader sees now is a whole backup, and the one to trust. */
function asWritten(
	ctx: BackupContext,
	states: ReadonlyMap<string, KeyState>,
	id: string,
	valid: readonly Candidate[],
): boolean {
	const manifest = visible(states.get(keyOf(ctx, id, MANIFEST)));
	const candidate = valid.find((c) =>
		c.versions.some((v) => v.versionId === manifest?.versionId),
	);
	if (!candidate) return false;
	// With no key to tell them apart, only the oldest is taken as written.
	if (ctx.trusted.length === 0 && candidate !== valid[0]) return false;
	const expected = [...candidate.picks];
	if (candidate.signature) {
		expected.push([keyOf(ctx, id, SIGNATURE), candidate.signature]);
	}
	return expected.every(([key, version]) => {
		const current = visible(states.get(key));
		return current !== undefined && sameContent(current, version);
	});
}

/**
 * The backups one repository has removed or written over and can still give
 * back, from the versions it keeps. An untouched backup costs no read.
 * Contents are read only where a key held several; `verify` is what checks
 * every object.
 */
export async function listHidden(
	ctx: BackupContext,
	options: HiddenOptions = {},
): Promise<HiddenListing> {
	const repository = repositoryOf(ctx, options.from, 'listHidden');
	const history = historyOf(ctx, repository, 'listHidden');
	const states = await statesOf(history, `${ctx.backup}/`);
	const reader = createReader(ctx, history, states, false);
	const listing: HiddenListing = {
		repository: repository.name,
		backups: [],
		altered: [],
		unreadable: [],
	};
	for (const [id, keys] of byBackup(ctx, states)) {
		const manifest = states.get(keyOf(ctx, id, MANIFEST));
		// No manifest was ever written: not a backup.
		if (!manifest || manifest.versions.length === 0) continue;
		const changed = keys.filter(diverged);
		if (changed.length === 0) continue;
		const hidden = visible(manifest) ? undefined : manifest.current;
		const { valid } = await reader.evaluate({
			call: 'listHidden',
			id,
			repository,
		});
		const [first] = valid;
		if (!first) {
			listing.unreadable.push(id);
		} else if (hidden) {
			listing.backups.push({
				...found(id, first.manifest),
				hiddenAt: hidden.at,
			});
		} else if (!asWritten(ctx, states, id, valid)) {
			const times = changed.map((k) => k.current?.at.getTime() ?? 0);
			listing.altered.push({
				...found(id, first.manifest),
				alteredAt: new Date(Math.max(...times)),
			});
		}
	}
	return listing;
}
