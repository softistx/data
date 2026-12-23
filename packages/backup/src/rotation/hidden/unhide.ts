import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type BackupContext, keyOf, repositoryOf } from '../../backups/context';
import {
	type At,
	failure,
	MANIFEST,
	SIGNATURE,
	stage,
} from '../../backups/read';
import { BackupError } from '../../errors/backup-error';
import { isBackupId } from '../../format/ids';
import { leaseLost, withLock } from '../../lock/run-locks';
import type {
	ObjectVersion,
	Repository,
	RepositoryHistory,
} from '../../repository/types';
import { type Candidate, createReader, type Reader } from './candidates';
import type { HiddenOptions } from './list';
import {
	historyOf,
	type KeyState,
	sameContent,
	statesOf,
	visible,
} from './states';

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
	 * The backups it wrote to, oldest first: `id` and every one it builds on
	 * that was not whole. Empty when nothing was missing.
	 */
	restored: string[];
	/** The keys of the locks `overrideLocks` went past. */
	overriddenLocks: string[];
}

/** One key to write again, from one of its versions. */
interface Write {
	key: string;
	version: ObjectVersion;
}

/** A backup to bring back. */
interface Plan {
	id: string;
	candidate: Candidate;
	/** In the order to write them: the manifest last. */
	writes: Write[];
}

function ambiguous(
	ctx: BackupContext,
	at: At,
	what: string,
	versions: readonly ObjectVersion[],
): BackupError {
	const list = versions
		.map((v) => `${v.versionId} of ${v.at.toISOString()}`)
		.join(', ');
	return new BackupError(
		`${at.call} on "${ctx.backup}": ${what}: ${list} ` +
			`(repository "${at.repository.name}")`,
		{
			code: 'AMBIGUOUS',
			backup: ctx.backup,
			id: at.id,
			repository: at.repository.name,
			versions: versions.map((v) => ({ versionId: v.versionId, at: v.at })),
		},
	);
}

/** The manifest `unhide` brings back: the one chosen, or the only one. */
async function choose(
	ctx: BackupContext,
	at: At,
	reader: Reader,
	choice: string | undefined,
): Promise<Candidate> {
	const { valid, versions, refusal } = await reader.evaluate(at);
	if (versions.length === 0) {
		throw failure(ctx, at, 'NOT_FOUND', 'no backup with that id');
	}
	if (choice !== undefined) {
		const chosen = valid.find((c) =>
			c.versions.some((v) => v.versionId === choice),
		);
		if (chosen) return chosen;
		if (!versions.some((v) => v.versionId === choice)) {
			throw failure(ctx, at, 'NOT_FOUND', 'no manifest version with that id');
		}
		throw failure(
			ctx,
			at,
			'INTEGRITY',
			'the chosen manifest version does not read, verify or match its objects',
		);
	}
	const [first] = valid;
	if (!first) {
		throw refusal ?? failure(ctx, at, 'INTEGRITY', 'the manifest is gone');
	}
	// A trusted signature is proof; without a key, two that differ are not.
	if (ctx.trusted.length === 0 && valid.length > 1) {
		throw ambiguous(
			ctx,
			at,
			'several manifests differ; choose one with `manifests`',
			valid.map((c) => c.versions[0]),
		);
	}
	return first;
}

async function planOf(
	ctx: BackupContext,
	at: At,
	history: RepositoryHistory,
	choice: string | undefined,
): Promise<Plan> {
	const states = await statesOf(history, `${ctx.backup}/${at.id}/`);
	const reader = createReader(ctx, history, states, true);
	const candidate = await choose(ctx, at, reader, choice);
	if (candidate.unsettled.length > 0) {
		throw ambiguous(
			ctx,
			at,
			'several signatures differ; give `trusted` the public key',
			candidate.unsettled,
		);
	}
	const writes: Write[] = [];
	const differs = (state: KeyState | undefined, version: ObjectVersion) => {
		const current = visible(state);
		return !current || !sameContent(current, version);
	};
	for (const [key, version] of candidate.picks) {
		if (differs(states.get(key), version)) writes.push({ key, version });
	}
	const signature = keyOf(ctx, at.id, SIGNATURE);
	if (
		candidate.signature &&
		differs(states.get(signature), candidate.signature)
	) {
		writes.push({ key: signature, version: candidate.signature });
	}
	const manifest = keyOf(ctx, at.id, MANIFEST);
	const current = visible(states.get(manifest));
	if (
		!current ||
		(await reader.digest(manifest, current)) !== candidate.digest
	) {
		writes.push({ key: manifest, version: candidate.versions[0] });
	}
	return { id: at.id, candidate, writes };
}

/** Writes again each key of one backup that is not what its manifest says. */
async function writeBack(
	ctx: BackupContext,
	repository: Repository,
	history: RepositoryHistory,
	plan: Plan,
	file: string,
	held: () => boolean,
): Promise<void> {
	const { id, candidate } = plan;
	const { manifest } = candidate;
	const objects = new Map(
		[manifest.catalog, ...manifest.objects].map((object) => [
			keyOf(ctx, id, object.key),
			object,
		]),
	);
	for (const { key, version } of plan.writes) {
		const source: Repository = {
			...repository,
			name: repository.name,
			get: () => history.get(key, version.versionId),
		};
		const at: At = { call: 'unhide', id, repository: source };
		const object = objects.get(key);
		if (object) {
			// Checks the size and the digest against the manifest.
			await stage(ctx, at, object, file);
		} else {
			const stream = await source.get(key);
			if (!stream) throw failure(ctx, at, 'INTEGRITY', 'an object is missing');
			await Bun.write(file, new Response(stream));
		}
		if (!held()) throw leaseLost(ctx, 'unhide', id, repository.name);
		await repository.put(key, file);
	}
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
	return withLock(
		ctx,
		repository,
		'prune',
		'unhide',
		async (lease) => {
			const plans: Plan[] = [];
			const seen = new Set<string>();
			let next: string | null = id;
			while (next !== null && !seen.has(next)) {
				seen.add(next);
				const at: At = { call: 'unhide', id: next, repository };
				const plan = await planOf(ctx, at, history, options.manifests?.[next]);
				plans.unshift(plan);
				next = plan.candidate.manifest.parent;
			}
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
			};
		},
		options.overrideLocks ? overridden : undefined,
	);
}
