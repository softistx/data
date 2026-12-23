import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type BackupContext, keyOf, repositoryOf } from '../backups/context';
import {
	type At,
	fetchManifest,
	MANIFEST,
	SIGNATURE,
	stage,
} from '../backups/read';
import { BackupError } from '../errors/backup-error';
import { isBackupId } from '../format/ids';
import type { BackupKind, Manifest } from '../format/manifest';
import { leaseLost, withLock } from '../lock/run-locks';
import type {
	ObjectVersion,
	Repository,
	RepositoryHistory,
} from '../repository/types';

export interface HiddenOptions {
	/** The repository to read, by name. The first one by default. */
	from?: string | undefined;
}

/** A backup that was removed and whose versions the store still keeps. */
export interface HiddenBackup {
	id: string;
	/** When it was removed. */
	hiddenAt: Date;
	createdAt: Date;
	kind: BackupKind;
	parent: string | null;
	storedSize: number;
}

export interface HiddenListing {
	repository: string;
	/** Oldest first. */
	backups: HiddenBackup[];
	/** Ids removed whose first manifest is gone or does not read. */
	unreadable: string[];
}

/** What `unhide` brought back. */
export interface Unhidden {
	id: string;
	repository: string;
	/**
	 * The backups it wrote to, oldest first: `id` and every one it builds on
	 * that was not whole. Empty when nothing was missing.
	 */
	restored: string[];
}

/** One key, as the store's versions tell it. */
interface KeyState {
	current: ObjectVersion | undefined;
	/** The first bytes ever written there: what the backup wrote. */
	first: ObjectVersion | undefined;
}

function historyOf(
	ctx: BackupContext,
	repository: Repository,
	call: string,
): RepositoryHistory {
	if (!repository.history) {
		throw new TypeError(
			`${call} on "${ctx.backup}": the repository keeps no history ` +
				`(repository "${repository.name}")`,
		);
	}
	return repository.history;
}

async function statesOf(
	history: RepositoryHistory,
	prefix: string,
): Promise<Map<string, KeyState>> {
	const states = new Map<string, KeyState>();
	for await (const version of history.list(prefix)) {
		const state = states.get(version.key) ?? {
			current: undefined,
			first: undefined,
		};
		if (version.latest) state.current = version;
		// Newest first, so the last data version seen is the oldest.
		if (!version.hidden) state.first = version;
		states.set(version.key, state);
	}
	return states;
}

/** `repository` as it was first written: what `fetchManifest` and `stage` read. */
function asWritten(
	repository: Repository,
	history: RepositoryHistory,
	states: ReadonlyMap<string, KeyState>,
): Repository {
	return {
		...repository,
		name: repository.name,
		async get(key) {
			const first = states.get(key)?.first;
			return first && history.get(key, first.versionId);
		},
	};
}

/**
 * The backups one repository has removed and can still give back, read from
 * the first version of each manifest. Needs no key.
 */
export async function listHidden(
	ctx: BackupContext,
	options: HiddenOptions = {},
): Promise<HiddenListing> {
	const repository = repositoryOf(ctx, options.from, 'listHidden');
	const history = historyOf(ctx, repository, 'listHidden');
	const states = await statesOf(history, `${ctx.backup}/`);
	const past = asWritten(repository, history, states);
	const backups: HiddenBackup[] = [];
	const unreadable: string[] = [];
	for (const [key, state] of [...states].sort(([a], [b]) => (a < b ? -1 : 1))) {
		const [id, file, ...rest] = key.slice(ctx.backup.length + 1).split('/');
		if (file !== MANIFEST || rest.length > 0 || !isBackupId(id)) continue;
		if (!state.current?.hidden) continue;
		try {
			const manifest = await fetchManifest(ctx, {
				call: 'listHidden',
				id,
				repository: past,
			});
			backups.push({
				id,
				hiddenAt: state.current.at,
				createdAt: new Date(manifest.createdAt),
				kind: manifest.kind,
				parent: manifest.parent,
				storedSize: [manifest.catalog, ...manifest.objects].reduce(
					(sum, o) => sum + o.size,
					0,
				),
			});
		} catch (error) {
			if (!(error instanceof BackupError)) throw error;
			unreadable.push(id);
		}
	}
	return { repository: repository.name, backups, unreadable };
}

/** A backup to bring back: the keys that are not as first written. */
interface Plan {
	at: At;
	manifest: Manifest;
	/** In the order to write them: the manifest last. */
	keys: string[];
}

/** Whether what a reader sees at a key is not what was first written there. */
function changed({ current, first }: KeyState): boolean {
	if (!first) return false;
	if (!current || current.hidden) return true;
	return (
		current.versionId !== first.versionId &&
		(current.size !== first.size || current.etag !== first.etag)
	);
}

async function planOf(
	ctx: BackupContext,
	repository: Repository,
	history: RepositoryHistory,
	id: string,
): Promise<Plan> {
	const states = await statesOf(history, `${ctx.backup}/${id}/`);
	const past = asWritten(repository, history, states);
	const at: At = { call: 'unhide', id, repository: past };
	const manifest = await fetchManifest(ctx, at);
	const needed = [...manifest.objects, manifest.catalog].map((o) =>
		keyOf(ctx, id, o.key),
	);
	if (needed.some((key) => !states.get(key)?.first)) {
		throw new BackupError(
			`unhide on "${ctx.backup}": an object is missing, erased by the store ` +
				`(repository "${repository.name}")`,
			{
				code: 'INTEGRITY',
				backup: ctx.backup,
				id,
				repository: repository.name,
			},
		);
	}
	const all = [...needed, keyOf(ctx, id, SIGNATURE), keyOf(ctx, id, MANIFEST)];
	const keys = all.filter((key) => {
		const state = states.get(key);
		return state !== undefined && changed(state);
	});
	return { at, manifest, keys };
}

/** Writes again, from its first version, each key of one backup that changed. */
async function writeBack(
	ctx: BackupContext,
	repository: Repository,
	plan: Plan,
	folder: string,
	held: () => boolean,
): Promise<void> {
	const { at, manifest } = plan;
	const objects = new Map(
		[manifest.catalog, ...manifest.objects].map((o) => [
			keyOf(ctx, at.id, o.key),
			o,
		]),
	);
	const file = join(folder, 'object');
	for (const key of plan.keys) {
		const object = objects.get(key);
		if (object) {
			// Checks the size and the digest against the manifest.
			await stage(ctx, at, object, file);
		} else {
			const stream = await at.repository.get(key);
			if (!stream) {
				throw new BackupError(
					`unhide on "${ctx.backup}": an object is missing, erased by the store ` +
						`(repository "${repository.name}")`,
					{
						code: 'INTEGRITY',
						backup: ctx.backup,
						id: at.id,
						repository: repository.name,
					},
				);
			}
			await Bun.write(file, new Response(stream));
		}
		if (!held()) throw leaseLost(ctx, 'unhide', at.id, repository.name);
		await repository.put(key, file);
	}
}

/**
 * Brings a removed backup back, with every backup it builds on, by writing
 * the first version of each of their objects again — which needs no right to
 * delete anything. Under the lock. Everything is planned before anything is
 * written, the oldest ancestor is written first and each manifest last, so
 * one that stops half-way leaves no backup that looks whole and is not.
 *
 * `prune` applies its policy to it again: `hold` it to keep it.
 */
export async function unhideBackup(
	ctx: BackupContext,
	id: string,
	options: HiddenOptions = {},
): Promise<Unhidden> {
	if (!isBackupId(id)) {
		throw new TypeError(`unhide on "${ctx.backup}": the id is not a backup id`);
	}
	const repository = repositoryOf(ctx, options.from, 'unhide');
	const history = historyOf(ctx, repository, 'unhide');
	return withLock(ctx, repository, 'prune', 'unhide', async (lease) => {
		const plans: Plan[] = [];
		const seen = new Set<string>();
		let next: string | null = id;
		while (next !== null && !seen.has(next)) {
			seen.add(next);
			const plan = await planOf(ctx, repository, history, next);
			plans.unshift(plan);
			next = plan.manifest.parent;
		}
		const folder = await mkdtemp(join(ctx.tmpDir, 'nxgt-backup-unhide-'));
		const restored: string[] = [];
		try {
			for (const plan of plans) {
				if (plan.keys.length === 0) continue;
				await writeBack(ctx, repository, plan, folder, () => lease.held());
				restored.push(plan.at.id);
			}
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
		return { id, repository: repository.name, restored };
	});
}
