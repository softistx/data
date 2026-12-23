import { join } from 'node:path';
import type { BackupContext } from '../backups/context';
import { BackupError } from '../errors/backup-error';
import { upTo } from '../files/streams';
import { isBackupId, newBackupId } from '../format/ids';
import type { Repository } from '../repository/types';

export const LOCK_FORMAT = 'nxgt-backup-lock/1';
export const LOCKS = 'locks';

/** The largest lock file read: a few hundred bytes are written. */
const LOCK_MAX_BYTES = 4096;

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
	/** Stops renewing and removes the lock. Never rejects. */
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

function lockKey(ctx: BackupContext, id: string): string {
	return `${ctx.backup}/${LOCKS}/${id}.json`;
}

/** How many of the lock files found are read, or removed, at once. */
const AT_ONCE = 32;

/** Removes `key`, whatever the repository does; whether it did. */
async function forget(repository: Repository, key: string): Promise<boolean> {
	return Promise.resolve()
		.then(() => repository.delete(key))
		.then(
			() => true,
			() => false,
		);
}

/** `work` over every item, `AT_ONCE` at a time, until `done`. */
async function each<T>(
	items: readonly T[],
	work: (item: T) => Promise<void>,
	done: () => boolean = () => false,
): Promise<void> {
	let next = 0;
	const worker = async (): Promise<void> => {
		while (next < items.length && !done()) await work(items[next++] as T);
	};
	await Promise.all(
		Array.from({ length: Math.min(AT_ONCE, items.length) }, worker),
	);
}

/**
 * Removes the locks found long expired. One refusal and no other is tried:
 * the credentials may not delete, and there may be thousands.
 */
async function sweep(
	repository: Repository,
	expired: readonly string[],
): Promise<void> {
	const [first, ...rest] = expired;
	if (first === undefined || !(await forget(repository, first))) return;
	await each(rest, async (key) => {
		await forget(repository, key);
	});
}

/**
 * Removes this run's own lock. Where the credentials may not delete — an
 * append-only repository — it is overwritten as long expired instead, which
 * every reader takes as free; a holder of the delete right hides it later.
 */
async function giveUp(
	ctx: BackupContext,
	repository: Repository,
	folder: string,
	record: LockRecord,
): Promise<void> {
	try {
		await repository.delete(lockKey(ctx, record.id));
	} catch {
		if (!repository.appendOnly) return;
		await writeLock(ctx, repository, folder, {
			...record,
			expiresAt: new Date(0).toISOString(),
		}).catch(() => undefined);
	}
}

type LockState = 'held' | 'expired' | 'gone';

/**
 * Whether another writer may still hold the lock at `key`. A lock that does
 * not read as one is held: nothing says when it ends, and guessing wrong
 * lets two writers in. One past its `expiresAt` by a whole lease more —
 * room for the two clocks to disagree — is not: its holder stopped at
 * `expiresAt`, since it could not renew. Only the content says so: a lock's
 * name keeps the time it was first taken, however long it has been renewed.
 */
async function stateOf(
	ctx: BackupContext,
	repository: Repository,
	key: string,
	now: number,
): Promise<LockState> {
	const stream = await repository.get(key);
	if (!stream) return 'gone';
	const record = readLock(
		new TextDecoder().decode(await upTo(stream, LOCK_MAX_BYTES)),
	);
	if (!record) return 'held';
	return Date.parse(record.expiresAt) + ctx.lease >= now ? 'held' : 'expired';
}

async function writeLock(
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
		await writeLock(ctx, repository, folder, record);
	} catch (error) {
		// A put that rejected after it landed still leaves a lock behind,
		// which would hold every writer off for two leases.
		await giveUp(ctx, repository, folder, record);
		throw error;
	}
	const lease = renewing(ctx, repository, folder, record, deadline);
	try {
		const own = lockKey(ctx, record.id);
		await refuseOthers(ctx, repository, own, call, overridden);
	} catch (error) {
		await lease.release();
		throw error;
	}
	return lease;
}

async function refuseOthers(
	ctx: BackupContext,
	repository: Repository,
	own: string,
	call: string,
	overridden: string[] | undefined,
): Promise<void> {
	const now = Date.now();
	const others: string[] = [];
	for await (const key of repository.list(`${ctx.backup}/${LOCKS}/`)) {
		if (key !== own && key.endsWith('.json')) others.push(key);
	}
	const expired: string[] = [];
	let held = false;
	await each(
		others,
		async (key) => {
			const state = await stateOf(ctx, repository, key, now);
			if (state === 'expired') expired.push(key);
			if (state !== 'held') return;
			if (overridden) overridden.push(key);
			else held = true;
		},
		() => held,
	);
	if (held) {
		throw new BackupError(
			`${call} on "${ctx.backup}": another create, prune, hold or unhide has ` +
				`the lock (repository "${repository.name}")`,
			{ code: 'LOCKED', backup: ctx.backup, repository: repository.name },
		);
	}
	await sweep(repository, expired);
}

/**
 * The lease, renewed every third of it. A renewal that fails is not
 * retried early: the lease simply runs out, and `held()` says so from the
 * moment it does — before any other writer may take the lock. Once out it
 * stays out, and nothing more is written: a slow renewal that lands after
 * the end does not bring it back, since another writer may have found the
 * lock stale by then and taken its own.
 */
function renewing(
	ctx: BackupContext,
	repository: Repository,
	folder: string,
	record: LockRecord,
	firstDeadline: number,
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
			await renewal;
			await giveUp(ctx, repository, folder, record);
		},
	};
}
