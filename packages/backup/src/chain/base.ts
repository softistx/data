import type { Decrypter } from 'age-encryption';
import { manifestIds } from '../backups/list';
import { type At, failure, fetchPinned } from '../backups/read';
import type { Run } from '../backups/run';
import { BackupError } from '../errors/backup-error';
import type { BackupKind, Manifest } from '../format/manifest';
import type { Repository } from '../repository/types';
import type { Since } from '../source/types';
import { evictedHolders } from './evict';
import { catalogOf, type Known, knownOf } from './known';
import { chainOf } from './view';

/** The backup a new one builds on, and what it recorded. */
export interface Base {
	manifest: Manifest;
	/** What the source is given. */
	since: Since;
	/** Its entries by name, with where each object is. */
	known: ReadonlyMap<string, Known>;
	/** Format 2: the manifest digest of every backup an entry can point to. */
	pins: ReadonlyMap<string, string>;
	/** Format 2: the backups whose entries are stored again. */
	evicted: ReadonlySet<string>;
}

export interface BaseOptions {
	kind: Exclude<BackupKind, 'full'>;
	/** Where to look: the first repository still in the run by default. */
	from: string | undefined;
	decrypter: Decrypter;
	sourceKind: string;
	/** Where to stage the catalog. */
	path: string;
}

/**
 * The newest backup a `kind` backup builds on, in `repository`, older than
 * the new one and of the format being written: the newest readable one for an
 * incremental, the newest readable full one for a differential. One that does
 * not read is passed over, not built on — and, in format 2, one whose holders
 * are not all there as pinned.
 */
async function newestFor(
	run: Run,
	repository: Repository,
	kind: BaseOptions['kind'],
): Promise<{ manifest: Manifest; sha256: string }> {
	const wanted = `nxgt-backup/${run.ctx.format}`;
	const ids = (await manifestIds(run.ctx, repository)).filter(
		(id) => id < run.id,
	);
	for (const id of ids.reverse()) {
		try {
			const at: At = { call: 'create', id, repository };
			const read = await fetchPinned(run.ctx, at);
			const { manifest } = read;
			if (manifest.format !== wanted) continue;
			if (kind === 'differential' && manifest.kind !== 'full') continue;
			if (manifest.format === 'nxgt-backup/2') {
				await chainOf(run.ctx, at, manifest);
			}
			return read;
		} catch (error) {
			if (!(error instanceof BackupError)) throw error;
		}
	}
	throw new BackupError(
		`create on "${run.ctx.backup}": no ${kind === 'differential' ? 'full ' : ''}` +
			`backup to build on (repository "${repository.name}")`,
		{
			code: 'NOT_FOUND',
			backup: run.ctx.backup,
			id: run.id,
			repository: repository.name,
		},
	);
}

/**
 * Leaves out of the run every other repository that does not hold the
 * whole chain of `base`: a backup built on one it lacks could not be
 * restored from there.
 */
async function requireEverywhere(
	run: Run,
	base: Manifest,
	sha256: string,
	from: Repository,
): Promise<void> {
	await Promise.all(
		run.ctx.repositories
			.filter((r) => r !== from && !run.failed.has(r.name))
			.map(async (repository) => {
				const at: At = { call: 'create', id: base.id, repository };
				try {
					const read = await fetchPinned(run.ctx, at);
					if (base.format === 'nxgt-backup/2' && read.sha256 !== sha256) {
						throw failure(
							run.ctx,
							at,
							'INTEGRITY',
							'the backup it builds on differs in this repository',
						);
					}
					await chainOf(run.ctx, at, read.manifest);
				} catch (error) {
					run.failed.set(
						repository.name,
						error instanceof BackupError && error.code === 'NOT_FOUND'
							? failure(
									run.ctx,
									{ ...at, id: run.id },
									'NOT_FOUND',
									'the backup it builds on is not in this repository',
								)
							: error,
					);
				}
			}),
	);
}

/** The repository to read the base from: `from`, or the first still in the run. */
function sourceRepository(run: Run, from: string | undefined): Repository {
	const named =
		from === undefined
			? run.ctx.repositories.find((r) => !run.failed.has(r.name))
			: run.ctx.repositories.find((r) => r.name === from);
	if (!named) {
		throw new TypeError(
			`create on "${run.ctx.backup}": no repository has that name`,
		);
	}
	// Read without its lock, a prune could remove the base mid-read.
	if (run.failed.has(named.name)) throw run.failed.get(named.name);
	return named;
}

function sameRecipients(a: readonly string[], b: readonly string[]): boolean {
	const set = new Set(a);
	return set.size === new Set(b).size && b.every((r) => set.has(r));
}

/**
 * Finds the backup a new one builds on, checks everything it reads from is
 * there, and reads its catalog: what the source gets as `since`, and where
 * each entry's object already is. A base encrypted to other recipients is
 * refused: pointing to its objects would keep a removed key able to read
 * the new backup, and a new one unable to.
 */
export async function baseOf(run: Run, options: BaseOptions): Promise<Base> {
	const repository = sourceRepository(run, options.from);
	const { manifest, sha256 } = await newestFor(run, repository, options.kind);
	const at: At = { call: 'create', id: manifest.id, repository };
	const chain = await chainOf(run.ctx, at, manifest);
	if (!sameRecipients(manifest.recipients, run.ctx.recipients)) {
		throw new TypeError(
			`create on "${run.ctx.backup}": the backup it builds on is encrypted ` +
				'to other recipients; make a full backup first',
		);
	}
	const catalog = await catalogOf(run, options, at, manifest, chain);
	await requireEverywhere(run, manifest, sha256, repository);
	const known = knownOf(manifest.id, catalog.entries);
	const holds = manifest.format === 'nxgt-backup/2' ? manifest.holders : [];
	return {
		manifest,
		since: {
			id: manifest.id,
			position: catalog.position,
			// What a source may see: not where the objects are.
			entries: new Map(
				[...known].map(([name, k]) => [
					name,
					{ size: k.size, sha256: k.sha256, fingerprint: k.fingerprint },
				]),
			),
		},
		known,
		pins: new Map([
			...holds.map((h) => [h.id, h.sha256] as const),
			[manifest.id, sha256],
		]),
		evicted:
			run.ctx.format === 2
				? evictedHolders(known, run.ctx.maxHolders)
				: new Set(),
	};
}
