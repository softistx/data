import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';
import type { RestoreTarget } from '@softistx/backup';
import {
	checkConnection,
	type PostgresConnection,
} from '../connection/options';
import { checkRoleName } from '../database/name';
import { aborted, PostgresBackupError } from '../errors';
import {
	ENTRIES,
	type EntryName,
	type PostgresBackupManifest,
	parseManifest,
} from '../format/manifest';
import {
	debianToolsDirectory,
	type ToolsDirectory,
	toolPath,
} from '../tools/locate';
import type { Present } from './list';
import { type Destination, prepare } from './prepare';
import { type Restoring, restoreData, restoreSchema } from './sections';
import { compareRestored, type PostgresRestoreCheck } from './verify';

export interface PostgresTargetOptions {
	/**
	 * The database to restore into: empty, or not there yet, in which case it
	 * is created and the account needs `CREATEDB`.
	 */
	connection: PostgresConnection;
	/** Create it from this database, one an administrator prepared with its extensions. */
	template?: string | undefined;
	/**
	 * Who owns what is restored, the database included when this restore
	 * creates it: `pg_restore --role`. The account must be allowed to
	 * `SET ROLE` to it, else `DENIED`. The account itself by default.
	 */
	role?: string | undefined;
	/**
	 * Require that this restore creates the database: one that is already
	 * there, even empty, is `EXISTS`. `false` by default.
	 */
	mustCreate?: boolean | undefined;
	/** The database connected to in order to create the other. `postgres` by default. */
	maintenanceDatabase?: string | undefined;
	/** Where `pg_restore` of a major is. Debian's `/usr/lib/postgresql/<major>/bin` by default. */
	toolsDirectory?: ToolsDirectory | undefined;
	/** Where the two schema sections are staged. The system's temporary folder by default. */
	tmpDir?: string | undefined;
}

export interface PostgresTarget extends RestoreTarget {
	/**
	 * `true` once the server has confirmed that this target created the
	 * database: only then is it the caller's to drop.
	 */
	readonly created: boolean;
	/**
	 * After the restore: every entry arrived, and each table holds the rows
	 * the backup counted. Throws `INCOMPLETE` or `MISMATCH`. It reads every
	 * row: `signal` stops it, with `ABORTED`.
	 */
	verify(options?: {
		signal?: AbortSignal | undefined;
	}): Promise<PostgresRestoreCheck>;
}

/** The longest `database` entry read: names and counts, never rows. */
const MANIFEST_MAX_BYTES = 64 * 1024 * 1024;

const WHERE = 'postgresTarget';

const malformed = (what: string) =>
	new PostgresBackupError(`${WHERE}: ${what}`, 'MALFORMED');

async function manifestFrom(
	stream: ReadableStream<Uint8Array>,
): Promise<PostgresBackupManifest> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of stream) {
		size += chunk.length;
		if (size > MANIFEST_MAX_BYTES) {
			throw malformed('the database entry is larger than 64 MiB');
		}
		chunks.push(chunk);
	}
	return parseManifest(new TextDecoder().decode(Buffer.concat(chunks)));
}

interface State {
	/** The entries restored, in order. */
	done: number;
	/** An entry is being written, or one failed: nothing more is taken. */
	busy: boolean;
	created: boolean;
	manifest?: PostgresBackupManifest;
	ready?: { pgRestore: string; present: Present };
}

async function restoreEntry(
	options: PostgresTargetOptions,
	state: State,
	name: EntryName,
	stream: ReadableStream<Uint8Array>,
	signal: AbortSignal | undefined,
): Promise<void> {
	if (name === 'database') {
		const manifest = await manifestFrom(stream);
		const to: Destination = {
			connection: options.connection,
			maintenanceDatabase: options.maintenanceDatabase ?? 'postgres',
			template: options.template,
			role: options.role,
			mustCreate: options.mustCreate,
			created: () => {
				state.created = true;
			},
			signal,
		};
		const directory = options.toolsDirectory ?? debianToolsDirectory;
		const tool = (major: number) =>
			toolPath(directory, major, 'pg_restore', WHERE);
		const { present, major } = await prepare(to, manifest, tool);
		state.manifest = manifest;
		state.ready = { pgRestore: await tool(major), present };
		return;
	}
	const { pgRestore, present } = state.ready as NonNullable<State['ready']>;
	const to: Restoring = {
		pgRestore,
		connection: options.connection,
		role: options.role,
		tmpDir: options.tmpDir ?? tmpdir(),
		signal,
	};
	return name === 'data'
		? restoreData(to, stream)
		: restoreSchema(to, stream, present);
}

/**
 * A PostgreSQL database as a restore target. It takes the four entries of a
 * `postgresSource` backup in their order, once: one target, one restore.
 * Restoring runs functions of the backed-up database with the account's rights.
 */
export function postgresTarget(options: PostgresTargetOptions): PostgresTarget {
	checkConnection(options?.connection, WHERE);
	if (options.tmpDir !== undefined && !isAbsolute(options.tmpDir)) {
		throw new TypeError(`${WHERE}: tmpDir must be an absolute path`);
	}
	if (options.role !== undefined) checkRoleName(options.role, WHERE);
	const state: State = { done: 0, busy: false, created: false };
	return {
		get created() {
			return state.created;
		},
		async write(name, stream, { signal } = {}) {
			if (state.busy || name !== ENTRIES[state.done]) {
				await stream.cancel().catch(() => undefined);
				throw malformed(
					'an entry came out of order, twice, or after one that failed',
				);
			}
			if (signal?.aborted) {
				await stream.cancel().catch(() => undefined);
				throw aborted(WHERE);
			}
			state.busy = true;
			await restoreEntry(
				options,
				state,
				ENTRIES[state.done] as EntryName,
				stream,
				signal,
			);
			state.done++;
			state.busy = false;
		},
		async verify({ signal } = {}) {
			const { manifest, done } = state;
			if (!manifest || done !== ENTRIES.length) {
				throw new PostgresBackupError(
					`${WHERE}: the restore is not complete: ${done} of ${ENTRIES.length} entries`,
					'INCOMPLETE',
				);
			}
			return compareRestored(options.connection, manifest, {
				role: options.role,
				signal,
			});
		},
	};
}
