import { type Gate, gateOf } from '../abort/gate';
import type { BackupContext } from '../backups/context';
import { newBackupId } from '../format/ids';
import type { Repository } from '../repository/types';
import { refuseOthers } from './others';
import {
	giveUp,
	type Lease,
	LOCK_FORMAT,
	type LockRecord,
	lockKey,
	writeLock,
} from './record';
import { renewing } from './renewing';

/**
 * Takes the definition's lock in `repository`, or throws `LOCKED`.
 *
 * The lock is a file of its own, written **before** looking for others:
 * a writer that then finds any other live lock removes its own and gives
 * up. Two writers can both give up — never both go on, since each looks
 * only after its own lock is there. That needs no conditional write, only a
 * listing that shows a key as soon as its `put` resolved — what a local
 * folder and AWS S3 do, and what a store must do for the lock to hold.
 *
 * The lease is renewed while the others are read, which takes time where
 * expired locks have piled up. With `overridden`, a held lock does not stop
 * this writer: its key is pushed there instead.
 */
export async function acquireLock(
	ctx: BackupContext,
	repository: Repository,
	operation: LockRecord['operation'],
	folder: string,
	call: string,
	overridden?: string[],
	gate: Gate = gateOf(ctx, call, undefined),
): Promise<Lease> {
	const record: LockRecord = {
		format: LOCK_FORMAT,
		id: newBackupId(new Date()),
		operation,
		expiresAt: new Date(Date.now() + ctx.lease).toISOString(),
	};
	// The deadline the holder keeps is its own monotonic clock's, read before
	// the write begins: a wall clock stepped back would stretch it.
	const deadline = performance.now() + ctx.lease;
	try {
		await gate.race(
			() => writeLock(ctx, repository, folder, record),
			() => giveUp(ctx, repository, folder, record),
		);
	} catch (error) {
		// A put that rejected after it landed still leaves a lock behind,
		// which would hold every writer off for two leases.
		await gate
			.bounded(giveUp(ctx, repository, folder, record))
			.catch(() => undefined);
		throw error;
	}
	const lease = renewing(ctx, repository, folder, record, deadline, gate);
	try {
		const own = lockKey(ctx, record.id);
		await gate.race(() => refuseOthers(ctx, repository, own, call, overridden));
	} catch (error) {
		await lease.release();
		throw error;
	}
	return lease;
}
