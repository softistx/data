import type { BackupContext } from '../backups/context';
import { BackupError } from '../errors/backup-error';
import { upTo } from '../files/streams';
import type { Repository } from '../repository/types';
import { LOCKS, readLock } from './record';

/** The largest lock file read: a few hundred bytes are written. */
const LOCK_MAX_BYTES = 4096;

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

export async function refuseOthers(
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
