import type { Gate } from '../abort/gate';
import type { BackupContext } from '../backups/context';
import { type At, fetchPinned } from '../backups/read';
import { BackupError } from '../errors/backup-error';
import { isBackupId, timeOfId } from '../format/ids';
import type { Manifest } from '../format/manifest';
import type { Holder } from '../format/manifest-2';
import type { Repository } from '../repository/types';
import { needsOfUnreadable } from './needs';
import type { Candidate } from './policy';

/** Every key under `<backup>/`, grouped by backup id. */
export async function scan(
	ctx: BackupContext,
	repository: Repository,
): Promise<Map<string, string[]>> {
	const prefix = `${ctx.backup}/`;
	const byId = new Map<string, string[]>();
	for await (const key of repository.list(prefix)) {
		const id = key.slice(prefix.length).split('/')[0] as string;
		if (!isBackupId(id)) continue;
		const keys = byId.get(id) ?? [];
		keys.push(key);
		byId.set(id, keys);
	}
	return byId;
}

/** What the repository's manifests give the plan. */
export interface Candidates {
	candidates: Candidate[];
	unreadable: string[];
	/** Backups whose needs cannot be told: older format 2 ones stay. */
	blind: string[];
	/** Whether anything there is, or calls itself, format 2. */
	format2: boolean;
}

function candidateOf(manifest: Manifest, id: string, held: boolean): Candidate {
	return {
		id,
		createdAt: new Date(manifest.createdAt),
		storedSize: [manifest.catalog, ...manifest.objects].reduce(
			(sum, o) => sum + o.size,
			0,
		),
		// Format 2 keeps its holders; its parent is information only.
		...(manifest.format === 'nxgt-backup/2'
			? { parent: null, holders: manifest.holders.map((h) => h.id) }
			: { parent: manifest.parent }),
		held,
	};
}

/**
 * Marks the format 2 candidates that are not usable: a holder whose manifest
 * is not there, does not read, or is not the one pinned. The rules are applied
 * to the usable ones too, so that a broken backup takes no good one's place.
 */
function markUnusable(
	candidates: Candidate[],
	pinned: ReadonlyMap<string, readonly Holder[]>,
	digests: ReadonlyMap<string, string>,
): void {
	for (const candidate of candidates) {
		const holders = pinned.get(candidate.id);
		if (holders?.some((h) => digests.get(h.id) !== h.sha256)) {
			candidate.unusable = true;
		}
	}
}

export async function candidatesOf(
	ctx: BackupContext,
	repository: Repository,
	ids: readonly string[],
	held: ReadonlySet<string>,
	gate: Gate,
): Promise<Candidates> {
	const found: Candidates = {
		candidates: [],
		unreadable: [],
		blind: [],
		format2: ctx.format === 2,
	};
	/** The digest of each format 2 manifest that reads, and what it pins. */
	const digests = new Map<string, string>();
	const pinned = new Map<string, readonly Holder[]>();
	for (const id of ids) {
		const at: At = { call: 'prune', id, repository };
		try {
			const { manifest, sha256 } = await fetchPinned(ctx, at);
			if (manifest.format === 'nxgt-backup/2') {
				found.format2 = true;
				digests.set(id, sha256);
				pinned.set(id, manifest.holders);
			}
			found.candidates.push(candidateOf(manifest, id, held.has(id)));
		} catch (error) {
			if (!(error instanceof BackupError)) throw error;
			// Listed, yet not there to read: what it needs cannot be told.
			if (error.code === 'NOT_FOUND') {
				found.blind.push(id);
				continue;
			}
			if (error.code !== 'INTEGRITY' && error.code !== 'SIGNATURE') throw error;
			found.unreadable.push(id);
			const needs = await needsOfUnreadable(ctx, repository, id, error, gate);
			if (!needs.complete) found.blind.push(id);
			if (needs.format2) found.format2 = true;
			// Stands in for it, held, so that the plan keeps what it names.
			found.candidates.push({
				id,
				createdAt: timeOfId(id),
				storedSize: 0,
				parent: needs.parent,
				holders: needs.holders,
				held: true,
				standIn: true,
			});
		}
	}
	markUnusable(found.candidates, pinned, digests);
	return found;
}
