import type { BoundBackup, RestoreTarget } from '@softistx/backup';
import type { PostgresTarget } from '../target/postgres-target';
import type { PostgresRestoreCheck } from '../target/verify';

/**
 * Restores `id` into `target`, then verifies it. An aborted
 * `backups.restore` rejects while the target may still be at work, so this
 * waits for it: once it settles, `target.created` is the last word and
 * nothing is still writing.
 */
export async function restoreVerified(
	backups: BoundBackup,
	id: string,
	target: PostgresTarget,
	identity: string,
	signal: AbortSignal | undefined,
): Promise<PostgresRestoreCheck> {
	let writing: Promise<unknown> = Promise.resolve();
	const tracked: RestoreTarget = {
		write(name, stream, options) {
			const written = target.write(name, stream, options);
			writing = written.catch(() => undefined);
			return written;
		},
	};
	try {
		await backups.restore(id, tracked, { identities: [identity], signal });
	} finally {
		await writing;
	}
	return target.verify({ signal });
}
