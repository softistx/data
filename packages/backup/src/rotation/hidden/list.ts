import { type BackupContext, keyOf, repositoryOf } from '../../backups/context';
import { MANIFEST, SIGNATURE } from '../../backups/read';
import { isBackupId } from '../../format/ids';
import type { BackupKind, Manifest } from '../../format/manifest';
import { createReader } from './candidates';
import {
	diverged,
	historyOf,
	type KeyState,
	sameContent,
	statesOf,
	visible,
} from './states';
import type { Candidate } from './types';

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

/**
 * A backup still listed but no longer what was written — or one, listed or
 * removed, with several manifests to choose among.
 */
export interface AlteredBackup extends Found {
	/** When the newest of the differing writes or markers was made. */
	alteredAt: Date;
}

export interface HiddenListing {
	repository: string;
	/** Removed, and `unhide` can bring them back. Oldest first. */
	backups: HiddenBackup[];
	/**
	 * Written over or partly hidden, and `unhide` can repair them — some only
	 * once a manifest is chosen. Oldest first.
	 */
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

/** Whether what a reader sees now is that whole backup. */
function asWritten(
	ctx: BackupContext,
	states: ReadonlyMap<string, KeyState>,
	id: string,
	candidate: Candidate,
): boolean {
	const manifest = visible(states.get(keyOf(ctx, id, MANIFEST)));
	if (!candidate.versions.some((v) => v.versionId === manifest?.versionId)) {
		return false;
	}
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
	const reader = createReader(
		ctx,
		history,
		states,
		false,
		'listHidden',
		repository.name,
	);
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
		const { candidates } = await reader.evaluate({
			call: 'listHidden',
			id,
			repository,
		});
		const whole = candidates.find((c) => !c.missing);
		if (!whole) {
			listing.unreadable.push(id);
		} else if (hidden && candidates.length === 1) {
			listing.backups.push({
				...found(id, whole.manifest),
				hiddenAt: hidden.at,
			});
		} else if (candidates.length > 1 || !asWritten(ctx, states, id, whole)) {
			const times = changed.map((k) => k.current?.at.getTime() ?? 0);
			listing.altered.push({
				...found(id, whole.manifest),
				alteredAt: new Date(Math.max(...times)),
			});
		}
	}
	return listing;
}
