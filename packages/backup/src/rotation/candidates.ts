import type { Gate } from '../abort/gate';
import { type BackupContext, keyOf } from '../backups/context';
import { type At, fetchManifest, MANIFEST } from '../backups/read';
import { BackupError } from '../errors/backup-error';
import { upTo } from '../files/streams';
import { isBackupId, timeOfId } from '../format/ids';
import { MANIFEST_MAX_BYTES } from '../format/manifest';
import type { Repository } from '../repository/types';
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

/**
 * The `parent` an unreadable manifest names, read from its raw bytes, or
 * nothing. Untrusted — the manifest did not read, or was not signed — but
 * it only ever keeps more: a backup this version cannot read, or one a
 * newer kind made, must not lose what it builds on.
 */
async function parentOfUnreadable(
	ctx: BackupContext,
	repository: Repository,
	id: string,
	gate: Gate,
): Promise<string | undefined> {
	const stream = await repository.get(keyOf(ctx, id, MANIFEST));
	if (!stream) return undefined;
	try {
		const value: unknown = JSON.parse(
			new TextDecoder().decode(await upTo(stream, MANIFEST_MAX_BYTES)),
		);
		const parent = (value as { parent?: unknown } | null)?.parent;
		return isBackupId(parent) && parent < id ? parent : undefined;
	} catch {
		// An aborted read is not a manifest that names no parent.
		gate.check();
		return undefined;
	}
}

export async function candidatesOf(
	ctx: BackupContext,
	repository: Repository,
	ids: readonly string[],
	held: ReadonlySet<string>,
	gate: Gate,
): Promise<{ candidates: Candidate[]; unreadable: string[] }> {
	const candidates: Candidate[] = [];
	const unreadable: string[] = [];
	for (const id of ids) {
		const at: At = { call: 'prune', id, repository };
		try {
			const manifest = await fetchManifest(ctx, at);
			candidates.push({
				id,
				createdAt: new Date(manifest.createdAt),
				storedSize: [manifest.catalog, ...manifest.objects].reduce(
					(sum, o) => sum + o.size,
					0,
				),
				parent: manifest.parent,
				held: held.has(id),
			});
		} catch (error) {
			if (!(error instanceof BackupError)) throw error;
			if (error.code === 'NOT_FOUND') continue;
			if (error.code !== 'INTEGRITY' && error.code !== 'SIGNATURE') throw error;
			unreadable.push(id);
			// Stands in for it, held, so that the plan keeps its parent.
			candidates.push({
				id,
				createdAt: timeOfId(id),
				storedSize: 0,
				parent: (await parentOfUnreadable(ctx, repository, id, gate)) ?? null,
				held: true,
				standIn: true,
			});
		}
	}
	return { candidates, unreadable };
}
