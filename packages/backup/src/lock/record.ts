import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackupContext } from '../backups/context';
import { isBackupId } from '../format/ids';
import type { Repository } from '../repository/types';

export const LOCK_FORMAT = 'nxgt-backup-lock/1';
export const LOCKS = 'locks';

/** What a writer holding a definition's lock in one repository writes there. */
export interface LockRecord {
	format: typeof LOCK_FORMAT;
	/** Its own id, which is also its key: `<backup>/locks/<id>.json`. */
	id: string;
	/** What holds it. */
	operation: 'create' | 'prune';
	/** When the lease ends unless renewed, as an ISO date, by the holder's clock. */
	expiresAt: string;
}

/** One repository's lock, held: renewed in the background until released. */
export interface Lease {
	readonly repository: Repository;
	/** Whether the lease is still sure to be held: renewed before it ran out. */
	held(): boolean;
	/**
	 * `operation`, which changes what the lock guards, hands back. While one
	 * has not settled, `release` does not remove the lock: another writer must
	 * not get in before what it does.
	 */
	awaiting<T>(operation: Promise<T>): Promise<T>;
	/**
	 * Stops renewing and removes the lock. Never rejects. With an operation
	 * still unanswered it resolves at once, and the lock is removed when that
	 * settles — or runs out, when it never does.
	 */
	release(): Promise<void>;
}

export function readLock(text: string): LockRecord | undefined {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return undefined;
	}
	if (typeof value !== 'object' || value === null) return undefined;
	const record = value as Record<string, unknown>;
	const expiresAt = record['expiresAt'];
	if (
		record['format'] !== LOCK_FORMAT ||
		!isBackupId(record['id']) ||
		(record['operation'] !== 'create' && record['operation'] !== 'prune') ||
		typeof expiresAt !== 'string' ||
		Number.isNaN(Date.parse(expiresAt))
	) {
		return undefined;
	}
	return {
		format: LOCK_FORMAT,
		id: record['id'] as string,
		operation: record['operation'] as LockRecord['operation'],
		expiresAt,
	};
}

export function lockKey(ctx: BackupContext, id: string): string {
	return `${ctx.backup}/${LOCKS}/${id}.json`;
}

export async function writeLock(
	ctx: BackupContext,
	repository: Repository,
	folder: string,
	record: LockRecord,
): Promise<void> {
	const file = join(folder, `${record.id}.lock.json`);
	await Bun.write(file, `${JSON.stringify(record)}\n`);
	await repository.put(lockKey(ctx, record.id), file);
}

/**
 * Removes this run's own lock. Where the credentials may not delete — an
 * append-only repository — it is overwritten as long expired instead, which
 * every reader takes as free; a holder of the delete right hides it later.
 * It stages that in a folder of its own: it may run after the call ended.
 */
export async function giveUp(
	ctx: BackupContext,
	repository: Repository,
	record: LockRecord,
): Promise<void> {
	try {
		await repository.delete(lockKey(ctx, record.id));
	} catch {
		if (!repository.appendOnly) return;
		let folder: string | undefined;
		try {
			folder = await mkdtemp(join(ctx.tmpDir, 'nxgt-backup-lock-'));
			await writeLock(ctx, repository, folder, {
				...record,
				expiresAt: new Date(0).toISOString(),
			});
		} catch {
			// The lock runs out on its own.
		} finally {
			if (folder) await rm(folder, { recursive: true, force: true });
		}
	}
}
