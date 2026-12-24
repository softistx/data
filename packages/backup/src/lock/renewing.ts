import type { Gate } from '../abort/gate';
import type { BackupContext } from '../backups/context';
import type { Repository } from '../repository/types';
import { giveUp, type Lease, type LockRecord, writeLock } from './record';

/**
 * The lease, renewed every third of it. A renewal that fails is not
 * retried early: the lease simply runs out, and `held()` says so from the
 * moment it does — before any other writer may take the lock. Once out it
 * stays out, and nothing more is written: a slow renewal that lands after
 * the end does not bring it back, since another writer may have found the
 * lock stale by then and taken its own.
 */
export function renewing(
	ctx: BackupContext,
	repository: Repository,
	folder: string,
	record: LockRecord,
	firstDeadline: number,
	gate: Gate,
): Lease {
	let deadline = firstDeadline;
	let lost = false;
	let renewal: Promise<void> | undefined;
	const held = (): boolean => {
		if (!lost && performance.now() >= deadline) {
			lost = true;
			clearInterval(timer);
		}
		return !lost;
	};
	const timer = setInterval(() => {
		// One renewal at a time: a slow store is not given a second write
		// racing the first for the same staged file.
		if (renewal || !held()) return;
		const next = performance.now() + ctx.lease;
		renewal = writeLock(ctx, repository, folder, {
			...record,
			expiresAt: new Date(Date.now() + ctx.lease).toISOString(),
		})
			.then(
				() => {
					if (held()) deadline = Math.max(deadline, next);
				},
				() => undefined,
			)
			.finally(() => {
				renewal = undefined;
			});
	}, ctx.lease / 3);
	timer.unref();
	return {
		repository,
		held,
		release: async () => {
			clearInterval(timer);
			const release = () => giveUp(ctx, repository, folder, record);
			const pending = renewal;
			if (pending) {
				await gate.bounded(pending).catch(() => {
					// Unanswered: if it lands after all, it must not leave a lock.
					void pending.then(release);
				});
			}
			await gate.bounded(release()).catch(() => undefined);
		},
	};
}
