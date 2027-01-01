import { isAbsolute } from 'node:path';
import type { KeepPolicy, Repository } from '@softistx/backup';
import {
	checkConnection,
	type PostgresConnection,
} from '../connection/options';
import { checkDatabaseName } from '../database/name';
import type { ToolsDirectory } from '../tools/locate';

/** A day hour by hour, two weeks day by day, two months week by week, a year month by month. */
export const DEFAULT_KEEP: KeepPolicy = {
	last: 24,
	daily: 14,
	weekly: 8,
	monthly: 12,
};

export interface PostgresBackupsOptions {
	/** The database backed up, and the account that reads and restores it. */
	connection: PostgresConnection;
	/** Where backups go: an absolute folder, or `@softistx/backup` repositories — `s3Repository` among them. */
	repository: string | Repository | readonly [Repository, ...Repository[]];
	/** The file `nxgt-postgres-backup keygen` wrote: an absolute path. */
	keyFile: string;
	/** The backup's name in the repository. The database's name by default. */
	name?: string | undefined;
	/** What `run` keeps after each backup; `false` keeps everything. `DEFAULT_KEEP` by default. */
	keep?: KeepPolicy | false | undefined;
	/** Create restored databases from this one, prepared with their extensions. */
	template?: string | undefined;
	/** The database connected to in order to create and drop others. `postgres` by default. */
	maintenanceDatabase?: string | undefined;
	/** Where `pg_dump` and `pg_restore` of a major are. */
	toolsDirectory?: ToolsDirectory | undefined;
	/** Where what is staged goes. The system's temporary folder by default. */
	tmpDir?: string | undefined;
}

/** Which backup to restore, and the new database it goes into. */
export interface RestoreIntoOptions {
	/**
	 * The database to create: a name on the same server with the same account,
	 * or a whole connection to another. One already there is `EXISTS`.
	 */
	into: string | PostgresConnection;
	/** A backup's id, or a time: the newest backup made at or before it. The newest by default. */
	at?: string | Date | undefined;
	/** Ends the call with `ABORTED`. A database already created stays. */
	signal?: AbortSignal | undefined;
}

// A copy of @softistx/backup's checkPolicy rule list (docs/agents/duplication.md):
// tied to KeepPolicy so a rule added there fails the typecheck here.
const RULES = [
	'last',
	'hourly',
	'daily',
	'weekly',
	'monthly',
	'yearly',
	'within',
	'maxTotalSize',
] as const satisfies readonly (keyof KeepPolicy)[];
type Missing = Exclude<keyof KeepPolicy, (typeof RULES)[number]>;
/** Fails to compile when KeepPolicy gains a rule RULES lacks. */
export const RULES_COVER_KEEP: [Missing] extends [never] ? true : never = true;

const WHERE = 'postgresBackups';

/** `keep` names a rule: checked when it is configured, not after a backup is stored. */
function checkKeep(keep: unknown): void {
	if (keep === undefined || keep === false) return;
	const policy = keep as Record<string, unknown> | null;
	const named =
		typeof policy === 'object' &&
		policy !== null &&
		RULES.some((rule) => policy[rule] !== undefined) &&
		RULES.every((rule) => {
			const value = policy[rule];
			return (
				value === undefined ||
				(Number.isSafeInteger(value) && (value as number) >= 1)
			);
		});
	if (!named) {
		throw new TypeError(
			`${WHERE}: keep must be false, or name rules each a whole number, 1 or more`,
		);
	}
}

/** The connection `restore` writes to. */
export function intoConnection(
	connection: PostgresConnection,
	into: RestoreIntoOptions['into'],
	where: string,
): PostgresConnection {
	const target =
		typeof into === 'string' ? { ...connection, database: into } : into;
	checkConnection(target, where);
	checkDatabaseName(target.database, where);
	return target;
}

function checkRepository(
	repository: PostgresBackupsOptions['repository'],
): void {
	const isRepository = (r: unknown) =>
		typeof (r as Partial<Repository> | null)?.name === 'string';
	if (
		typeof repository === 'string'
			? !isAbsolute(repository)
			: Array.isArray(repository)
				? !repository.every(isRepository)
				: !isRepository(repository)
	) {
		throw new TypeError(
			`${WHERE}: repository must be an absolute folder, or repositories`,
		);
	}
	if (Array.isArray(repository)) {
		const names = new Set(repository.map((r: Repository) => r.name));
		if (repository.length === 0 || names.size !== repository.length) {
			throw new TypeError(
				`${WHERE}: repository must list repositories, each under a name of its own`,
			);
		}
	}
}

export function checkOptions(options: PostgresBackupsOptions): void {
	checkConnection(options?.connection, WHERE);
	if (typeof options.keyFile !== 'string' || !isAbsolute(options.keyFile)) {
		throw new TypeError(`${WHERE}: keyFile must be an absolute path`);
	}
	checkRepository(options.repository);
	checkKeep(options.keep);
	if (options.tmpDir !== undefined && !isAbsolute(options.tmpDir)) {
		throw new TypeError(`${WHERE}: tmpDir must be an absolute path`);
	}
}
