import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type BackupContext, repositoryOf } from '../../backups/context';
import { isBackupId } from '../../format/ids';
import { withLock } from '../../lock/run-locks';
import type { Repository, RepositoryHistory } from '../../repository/types';
import type { HiddenOptions } from './list';
import { type Plan, planOf } from './plan';
import { historyOf } from './states';
import { writeBack } from './write-back';

export interface UnhideOptions extends HiddenOptions {
	/**
	 * Which manifest to bring back where several differ: a backup's id to the
	 * version id of its `manifest.json`, as an `AMBIGUOUS` error lists them.
	 */
	manifests?: Readonly<Record<string, string>> | undefined;
	/**
	 * Goes on although another lock is held, such as one left by someone who
	 * took the credentials. `overriddenLocks` says which. Only when no
	 * `create` or `prune` can be running. `false` by default.
	 */
	overrideLocks?: boolean | undefined;
}

/** What `unhide` brought back. */
export interface Unhidden {
	id: string;
	repository: string;
	/**
	 * The backups it wrote to, oldest first: `id` and every one it reads from
	 * that was not whole. Empty when nothing was missing.
	 */
	restored: string[];
	/** The keys of the locks `overrideLocks` went past. */
	overriddenLocks: string[];
	/**
	 * The ids, of `id` and those it builds on, whose `manifest.sig` was not
	 * written back: no trusted key, and the signatures written differ.
	 */
	signaturesLeft: string[];
}

/**
 * What to write, oldest first: the backup, and every holder it references
 * (format 2) or every backup it builds on (format 1). Not the holders of
 * holders, nor a format 2 backup's parent.
 */
async function plansOf(
	ctx: BackupContext,
	repository: Repository,
	history: RepositoryHistory,
	id: string,
	options: UnhideOptions,
): Promise<Plan[]> {
	const of = (next: string, pinned?: string) =>
		planOf(
			ctx,
			{ call: 'unhide', id: next, repository },
			history,
			options.manifests?.[next],
			pinned,
		);
	const first = await of(id);
	const { manifest } = first.candidate;
	const plans = [first];
	if (manifest.format === 'nxgt-backup/2') {
		for (const holder of [...manifest.holders].reverse()) {
			plans.unshift(await of(holder.id, holder.sha256));
		}
		return plans;
	}
	const seen = new Set([id]);
	let next = manifest.parent;
	while (next !== null && !seen.has(next)) {
		seen.add(next);
		const plan = await of(next);
		plans.unshift(plan);
		next = plan.candidate.manifest.parent;
	}
	return plans;
}

/**
 * Brings a removed or altered backup back, with every backup it builds on,
 * by writing again the versions its manifest names — which needs no right to
 * delete anything. Under the lock. Every version is checked before anything
 * is written, the oldest ancestor is written first and each manifest last,
 * so one that stops half-way leaves no backup that looks whole and is not.
 *
 * `prune` applies its policy to it again: `hold` it to keep it.
 */
export async function unhideBackup(
	ctx: BackupContext,
	id: string,
	options: UnhideOptions = {},
): Promise<Unhidden> {
	if (!isBackupId(id)) {
		throw new TypeError(`unhide on "${ctx.backup}": the id is not a backup id`);
	}
	const repository = repositoryOf(ctx, options.from, 'unhide');
	const history = historyOf(ctx, repository, 'unhide');
	const overridden: string[] = [];
	const work = withLock(
		ctx,
		repository,
		'prune',
		'unhide',
		async (lease) => {
			const plans = await plansOf(ctx, repository, history, id, options);
			const folder = await mkdtemp(join(ctx.tmpDir, 'nxgt-backup-unhide-'));
			const restored: string[] = [];
			try {
				for (const plan of plans) {
					if (plan.writes.length === 0) continue;
					const file = join(folder, 'object');
					await writeBack(ctx, repository, history, plan, file, () =>
						lease.held(),
					);
					restored.push(plan.id);
				}
			} finally {
				await rm(folder, { recursive: true, force: true });
			}
			return {
				id,
				repository: repository.name,
				restored,
				overriddenLocks: overridden,
				signaturesLeft: plans
					.filter((plan) => plan.candidate.unsettled)
					.map((plan) => plan.id),
			};
		},
		options.overrideLocks ? overridden : undefined,
	);
	try {
		return await work;
	} catch (error) {
		// The caller still has to clear the locks it went past.
		if (error instanceof Error && overridden.length > 0) {
			Object.assign(error, { overriddenLocks: overridden });
		}
		throw error;
	}
}
