import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type Gate, gateOf, underGate } from '../abort/gate';
import { type Base, baseOf } from '../chain/base';
import { decrypterFor } from '../crypto/keys';
import { BackupError, type RepositoryOutcome } from '../errors/backup-error';
import { CATALOG_FORMAT, type Catalog } from '../format/catalog';
import { newBackupId } from '../format/ids';
import {
	type BackupKind,
	MANIFEST_FORMAT,
	type Manifest,
} from '../format/manifest';
import { lockAll, releaseAll } from '../lock/run-locks';
import type { BackupSource } from '../source/types';
import { putManifest } from './commit';
import type { BackupContext } from './context';
import type { Created, CreateOptions } from './create-options';
import { nowhereLeft, type Stored, store, storeEntries } from './entries';
import { progressOf } from './progress';
import type { Run } from './run';

function bytes(text: string): ReadableStream<Uint8Array> {
	return new Response(text).body as ReadableStream<Uint8Array>;
}

function outcomesOf(run: Run): RepositoryOutcome[] {
	return run.ctx.repositories.map((repository) =>
		run.failed.has(repository.name)
			? {
					repository: repository.name,
					stored: false,
					error: run.failed.get(repository.name),
				}
			: { repository: repository.name, stored: true },
	);
}

function settle(run: Run, created: Created): Created {
	const stored = created.outcomes.filter((outcome) => outcome.stored).length;
	if (stored === created.outcomes.length) return created;
	const code = stored === 0 ? 'NOT_STORED' : 'PARTIAL';
	throw new BackupError(
		`create on "${run.ctx.backup}": stored in ${stored} of ${created.outcomes.length} repositories`,
		{ code, backup: run.ctx.backup, id: run.id, outcomes: created.outcomes },
	);
}

function kindOf(ctx: BackupContext, options: CreateOptions): BackupKind {
	const kind = options.kind ?? 'full';
	if (kind !== 'full' && kind !== 'incremental' && kind !== 'differential') {
		throw new TypeError(
			`create on "${ctx.backup}": kind must be full, incremental or differential`,
		);
	}
	return kind;
}

/** The catalog and the manifest of what was stored, then the outcome. */
async function finish(
	run: Run,
	source: BackupSource,
	createdAt: Date,
	stored: Stored,
	base: Base | undefined,
): Promise<Created> {
	const catalog: Catalog = {
		format: CATALOG_FORMAT,
		source: { kind: source.kind },
		entries: stored.entries,
		...(stored.position === undefined ? {} : { position: stored.position }),
	};
	const catalogObject = await store(
		run,
		'catalog.age',
		bytes(JSON.stringify(catalog)),
	);
	const kind = run.kind;
	const manifest: Manifest = {
		format: MANIFEST_FORMAT,
		backup: run.ctx.backup,
		id: run.id,
		createdAt: createdAt.toISOString(),
		kind,
		parent: base?.manifest.id ?? null,
		recipients: [...run.ctx.recipients],
		compression: 'zstd',
		catalog: catalogObject,
		objects: stored.objects,
	};
	await putManifest(run, manifest);
	return settle(run, {
		id: run.id,
		createdAt,
		kind,
		parent: manifest.parent,
		entries: stored.entries.length,
		reused: stored.reused,
		size: stored.entries.reduce((sum, entry) => sum + entry.size, 0),
		storedSize: [...stored.objects, catalogObject].reduce(
			(sum, o) => sum + o.size,
			0,
		),
		signed: run.ctx.signer !== undefined,
		outcomes: outcomesOf(run),
	});
}

/**
 * Reads every entry of `source`, and stores the backup in every repository:
 * each entry sealed and put in turn, then the catalog, then the manifest —
 * **last**, and only into a repository that took everything before it. A
 * repository that fails is left out from then on; the others go on. An
 * incremental or differential backup first finds the backup it builds on,
 * under the lock, and leaves out a repository that does not hold it.
 */
export async function createBackup(
	ctx: BackupContext,
	source: BackupSource,
	options: CreateOptions = {},
): Promise<Created> {
	const gate = gateOf(ctx, 'create', options.signal);
	return underGate(gate, () => create(ctx, source, options, gate));
}

async function create(
	ctx: BackupContext,
	source: BackupSource,
	options: CreateOptions,
	gate: Gate,
): Promise<Created> {
	if (ctx.trusted.length > 0 && !ctx.signer) {
		throw new TypeError(
			`create on "${ctx.backup}": trusted keys are set but no signing key, ` +
				'so this backup could not read what it writes',
		);
	}
	const kind = kindOf(ctx, options);
	const chained =
		options.kind === 'incremental' || options.kind === 'differential'
			? options
			: undefined;
	const decrypter = chained
		? decrypterFor(chained.identities, `create on "${ctx.backup}"`)
		: undefined;
	const createdAt = new Date();
	const folder = await mkdtemp(join(ctx.tmpDir, 'nxgt-backup-'));
	const run: Run = {
		ctx,
		id: newBackupId(createdAt),
		folder,
		failed: new Map(),
		leases: new Map(),
		kind,
		gate,
		progress: progressOf(options.onProgress, gate.signal),
	};
	gate.id = run.id;
	try {
		run.leases = await lockAll(ctx, 'create', folder, run.failed, gate);
		const base =
			chained && decrypter && !nowhereLeft(run)
				? await baseOf(
						{ ...run, ctx: gate.scope(ctx) },
						{
							kind: chained.kind,
							from: chained.from,
							decrypter,
							sourceKind: source.kind,
							path: join(folder, 'base.age'),
						},
					)
				: undefined;
		const stored = nowhereLeft(run)
			? { entries: [], objects: [], reused: 0, position: undefined }
			: await storeEntries(run, source, base);
		if (nowhereLeft(run)) {
			return settle(run, {
				id: run.id,
				createdAt,
				kind,
				parent: base?.manifest.id ?? null,
				entries: stored.entries.length,
				reused: 0,
				size: 0,
				storedSize: 0,
				signed: false,
				outcomes: outcomesOf(run),
			});
		}
		return await finish(run, source, createdAt, stored, base);
	} catch (error) {
		// Decided before the locks go: an abort while they do changes nothing.
		if (!gate.signal?.aborted) gate.committed = true;
		throw error;
	} finally {
		run.progress.end();
		await releaseAll(run.leases);
		await rm(folder, { recursive: true, force: true });
	}
}
