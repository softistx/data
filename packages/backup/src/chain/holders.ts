import type { BackupContext } from '../backups/context';
import { type At, failure, fetchPinned } from '../backups/read';
import { BackupError } from '../errors/backup-error';
import type { Manifest2 } from '../format/manifest-2';

/**
 * The manifest of every holder of a format 2 backup, by id, newest first —
 * each signed as `fetchManifest` requires and with the very bytes pinned. One
 * that is gone or differs is `INTEGRITY`. Holders of holders are not read:
 * nothing of theirs is referenced.
 */
export async function holdersOf(
	ctx: BackupContext,
	at: At,
	manifest: Manifest2,
): Promise<Map<string, Manifest2>> {
	const found = new Map<string, Manifest2>();
	for (const holder of [...manifest.holders].reverse()) {
		let read: Awaited<ReturnType<typeof fetchPinned>>;
		try {
			read = await fetchPinned(ctx, { ...at, id: holder.id });
		} catch (error) {
			if (error instanceof BackupError && error.code === 'NOT_FOUND') {
				throw failure(
					ctx,
					at,
					'INTEGRITY',
					'a backup it references is missing',
				);
			}
			throw error;
		}
		if (
			read.sha256 !== holder.sha256 ||
			read.manifest.format !== 'nxgt-backup/2'
		) {
			throw failure(
				ctx,
				at,
				'INTEGRITY',
				'a backup it references is not the one it was made with',
			);
		}
		found.set(holder.id, read.manifest);
	}
	return found;
}
