import type { Gate } from '../abort/gate';
import type { BackupKind } from '../format/manifest';
import type { Lease } from '../lock/record';
import { leaseLost } from '../lock/run-locks';
import type { Repository } from '../repository/types';
import { type BackupContext, keyOf } from './context';

/** One backup being written: the repositories that have not failed yet. */
export interface Run {
	ctx: BackupContext;
	id: string;
	folder: string;
	failed: Map<string, unknown>;
	/** Each repository's lock, held for the whole run. */
	leases: Map<string, Lease>;
	/** What it stores. */
	kind: BackupKind;
	gate: Gate;
}

/**
 * Puts one staged file into every repository still in the run — checking,
 * before each put, that the lock is still held there: a writer whose lease
 * ran out could be racing a prune that took the lock since. A put already
 * under way when it runs out is not cut short — nothing can be, without a
 * conditional write — so a prune leaves young backups alone.
 *
 * `put` says how one is waited for: by default, no longer than the signal
 * lets it, and what it stores after that is deleted.
 */
export async function putAll(
	run: Run,
	key: string,
	file: string,
	put: Put = abandonable(run),
): Promise<void> {
	await Promise.all(
		run.ctx.repositories
			.filter((repository) => !run.failed.has(repository.name))
			.map(async (repository) => {
				if (!run.leases.get(repository.name)?.held()) {
					run.failed.set(
						repository.name,
						leaseLost(run.ctx, 'create', run.id, repository.name),
					);
					return;
				}
				try {
					await put(repository, keyOf(run.ctx, run.id, key), file);
				} catch (error) {
					run.failed.set(repository.name, error);
				}
			}),
	);
}

/** How `putAll` puts into one repository. */
export type Put = (
	repository: Repository,
	key: string,
	file: string,
) => Promise<void>;

function abandonable({ gate }: Run): Put {
	return (repository, key, file) =>
		gate.race(
			() => repository.put(key, file, gate.options),
			() => repository.delete(key),
		);
}
