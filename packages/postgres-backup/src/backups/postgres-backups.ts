import {
	type BackupDefinition,
	type BackupInfo,
	type BoundBackup,
	defineBackup,
	localRepository,
	type Repository,
} from '@softistx/backup';
import type { BackupKeys } from './key-file';
import {
	bindingOf,
	type Context,
	type DrillReport,
	drillNewest,
	listOf,
	type RestoreReport,
	type RunReport,
	restoreAt,
	runOnce,
} from './operations';
import {
	checkOptions,
	type PostgresBackupsOptions,
	type RestoreIntoOptions,
} from './options';

export interface PostgresBackups {
	/** One scheduled run: a full backup, read back, then the rotation. */
	run(options?: { signal?: AbortSignal | undefined }): Promise<RunReport>;
	/** A backup into a database it creates, verified. */
	restore(options: RestoreIntoOptions): Promise<RestoreReport>;
	/** The newest backup restored into a throwaway database, verified, then dropped. */
	drill(options?: { signal?: AbortSignal | undefined }): Promise<DrillReport>;
	/** The backups the repository holds, oldest first. Reads the key file, for the key manifests are signed with. */
	list(): Promise<BackupInfo[]>;
	/** The `@softistx/backup` binding underneath, and the keys: for what this does not do. */
	binding(): Promise<{ backups: BoundBackup; keys: BackupKeys }>;
}

function repositoriesOf(
	repository: PostgresBackupsOptions['repository'],
): readonly [Repository, ...Repository[]] {
	if (typeof repository === 'string')
		return [localRepository({ path: repository })];
	if (Array.isArray(repository))
		return repository as [Repository, ...Repository[]];
	return [repository as Repository];
}

/** The backup's definition; `defineBackup`'s refusal, told as this call's. */
function definitionOf(options: PostgresBackupsOptions): BackupDefinition {
	try {
		return defineBackup({
			name: options.name ?? options.connection.database,
		});
	} catch (cause) {
		// The rule as `defineBackup` states it: that call stays its authority.
		const rule = String((cause as Error).message).replace(
			/^defineBackup: the name must be /,
			'',
		);
		throw new TypeError(
			options.name === undefined
				? `postgresBackups: the database's name cannot name a backup; give name: ${rule}`
				: `postgresBackups: name must be ${rule}`,
			{ cause },
		);
	}
}

/**
 * PostgreSQL backups with the decisions made: one key file, full backups
 * read back with the key, a rotation after each run, a drill, and a restore
 * into a new database. Built on `postgresSource` and `postgresTarget`, which
 * stay there for what this does not do.
 */
export function postgresBackups(
	options: PostgresBackupsOptions,
): PostgresBackups {
	checkOptions(options);
	const ctx: Context = {
		options,
		definition: definitionOf(options),
		repositories: repositoriesOf(options.repository),
	};
	return {
		binding: () => bindingOf(ctx),
		list: () => listOf(ctx),
		run: ({ signal } = {}) => runOnce(ctx, signal),
		restore: (at) => restoreAt(ctx, at),
		drill: ({ signal } = {}) => drillNewest(ctx, signal),
	};
}
