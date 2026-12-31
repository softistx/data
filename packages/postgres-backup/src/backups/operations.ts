import {
	type BackupDefinition,
	type BackupInfo,
	type BoundBackup,
	bindBackup,
	type Repository,
} from '@softistx/backup';
import { dropDatabase } from '../database/manage';
import { postgresSource } from '../source/postgres-source';
import { postgresTarget } from '../target/postgres-target';
import type { PostgresRestoreCheck } from '../target/verify';
import { restoreVerified } from './into';
import { type BackupKeys, readKeyFile } from './key-file';
import {
	DEFAULT_KEEP,
	intoConnection,
	type PostgresBackupsOptions,
	type RestoreIntoOptions,
} from './options';
import { chosenBackup, drillName } from './plan';

/** What one `run` did, for the logs: ids and sizes, never a key nor a row. */
export interface RunReport {
	id: string;
	entries: number;
	storedSize: number;
	/** The backups the rotation removed. */
	removed: string[];
}

/** What `restore` wrote and counted. */
export interface RestoreReport extends PostgresRestoreCheck {
	id: string;
	/** The database it created. */
	database: string;
}

/** What a drill restored and counted, in a database that is gone again. */
export interface DrillReport extends PostgresRestoreCheck {
	id: string;
}

export interface Bound {
	backups: BoundBackup;
	keys: BackupKeys;
}

/** What each operation reads: data only, the binding once the key file is read. */
export interface Context {
	options: PostgresBackupsOptions;
	definition: BackupDefinition;
	repositories: readonly [Repository, ...Repository[]];
	/** The key file read and the backup bound, once a call needed them. */
	ready?: Promise<Bound> | undefined;
}

/** `<call> on "<backup>"`: the call a consumer wrote, and the backup it was on. */
const named = (ctx: Context, call: string) =>
	`${call} on "${ctx.definition.name}"`;

/** The binding, the key file read on first use, and again after a failed read. */
export function bindingOf(ctx: Context): Promise<Bound> {
	if (!ctx.ready) {
		const { options } = ctx;
		const where = named(ctx, 'postgresBackups');
		const ready = readKeyFile(options.keyFile, where).then((keys) => ({
			keys,
			backups: bindBackup(ctx.definition, {
				repositories: ctx.repositories,
				recipients: [keys.recipient],
				signing: { key: keys.signingKey },
				tmpDir: options.tmpDir,
			}),
		}));
		// A failed read is tried again next call: the file may be fixed by then.
		ready.catch(() => {
			if (ctx.ready === ready) ctx.ready = undefined;
		});
		ctx.ready = ready;
	}
	return ctx.ready;
}

/** The backups the repository holds that read with the key, oldest first. */
export async function listOf(ctx: Context): Promise<BackupInfo[]> {
	return (await (await bindingOf(ctx)).backups.list()).backups;
}

/** A full backup, read back with the key, then the rotation. */
export async function runOnce(
	ctx: Context,
	signal: AbortSignal | undefined,
): Promise<RunReport> {
	const { connection, toolsDirectory, keep = DEFAULT_KEEP } = ctx.options;
	const { backups, keys } = await bindingOf(ctx);
	const created = await backups.create(
		postgresSource({ connection, toolsDirectory }),
		{ signal },
	);
	await backups.verify(created.id, { identities: [keys.identity], signal });
	const removed =
		keep === false ? [] : (await backups.prune({ keep, signal })).removed;
	return {
		id: created.id,
		entries: created.entries,
		storedSize: created.storedSize,
		removed: removed.map((decision) => decision.id),
	};
}

/** A target that has to create the database of `connection`. */
function freshTarget(ctx: Context, connection: typeof ctx.options.connection) {
	const { template, maintenanceDatabase, toolsDirectory, tmpDir } = ctx.options;
	return postgresTarget({
		connection,
		template,
		maintenanceDatabase,
		toolsDirectory,
		tmpDir,
		mustCreate: true,
	});
}

/** The backup `at.at` names into a database it creates. */
export async function restoreAt(
	ctx: Context,
	at: RestoreIntoOptions,
): Promise<RestoreReport> {
	const where = named(ctx, 'restore');
	const into = intoConnection(ctx.options.connection, at?.into, where);
	const { backups, keys } = await bindingOf(ctx);
	const id = chosenBackup(await listOf(ctx), at.at, where);
	const check = await restoreVerified(
		backups,
		id,
		freshTarget(ctx, into),
		keys.identity,
		at.signal,
	);
	return { id, database: into.database, ...check };
}

/**
 * The newest backup into a database of its own, its rows compared table by
 * table with the backup's, then dropped — whatever happened, and only if
 * this drill created it.
 */
export async function drillNewest(
	ctx: Context,
	signal: AbortSignal | undefined,
): Promise<DrillReport> {
	const { connection, maintenanceDatabase } = ctx.options;
	const { backups, keys } = await bindingOf(ctx);
	const id = chosenBackup(await listOf(ctx), undefined, named(ctx, 'drill'));
	const database = drillName();
	const target = freshTarget(ctx, { ...connection, database });
	const drop = async () => {
		if (!target.created) return;
		await dropDatabase(connection, database, {
			force: true,
			maintenanceDatabase,
		});
	};
	let check: PostgresRestoreCheck;
	try {
		check = await restoreVerified(backups, id, target, keys.identity, signal);
	} catch (error) {
		// The drill's own failure is the one to report.
		await drop().catch(() => undefined);
		throw error;
	}
	await drop();
	return { id, ...check };
}
