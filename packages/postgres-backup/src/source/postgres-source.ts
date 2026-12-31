import type { BackupSource, SourceEntry } from '@softistx/backup';
import { openSession, type Session } from '../connection/client';
import {
	checkConnection,
	type PostgresConnection,
} from '../connection/options';
import { aborted, PostgresBackupError } from '../errors';
import { manifestOf } from '../format/manifest';
import { readDatabase } from '../inspect/database';
import { readServer } from '../inspect/server';
import type { PostgresInspection } from '../inspect/types';
import { dumpStream } from '../tools/dump';
import { toolEnv } from '../tools/env';
import {
	debianToolsDirectory,
	supportedMajor,
	type ToolsDirectory,
	toolPath,
} from '../tools/locate';

export interface PostgresSourceOptions {
	/** The database to back up, and the account that reads it. */
	connection: PostgresConnection;
	/** Where `pg_dump` of a major is. Debian's `/usr/lib/postgresql/<major>/bin` by default. */
	toolsDirectory?: ToolsDirectory | undefined;
}

const WHERE = 'postgresSource';

/** Opens the transaction every read of the backup shares, and exports its snapshot. */
async function beginSnapshot(session: Session): Promise<string> {
	await session.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
	// The transaction waits, idle, while pg_dump runs: no timeout may end it.
	await session.query(
		`SELECT set_config(name, '0', true) FROM pg_catalog.pg_settings WHERE name IN
		('idle_in_transaction_session_timeout', 'statement_timeout', 'transaction_timeout')`,
	);
	await session.query('SET LOCAL row_security = off');
	await session.query('SET LOCAL search_path = pg_catalog');
	const [row] = await session.query<{ id: string }>(
		'SELECT pg_export_snapshot() AS id',
	);
	return (row as { id: string }).id;
}

function refuseUnreadable(found: PostgresInspection): void {
	const { unreadable, rowSecurity, unreadableLargeObjects } = found.account;
	if (found.account.canReadEverything) return;
	throw new PostgresBackupError(
		`${WHERE}: the account cannot read the whole database: ` +
			`${unreadable.length} relations or schemas, ${rowSecurity.length} tables ` +
			`behind row-level security, ${unreadableLargeObjects} large objects`,
		'DENIED',
	);
}

async function* entriesOf(
	options: PostgresSourceOptions,
	signal: AbortSignal | undefined,
): AsyncGenerator<SourceEntry> {
	const { connection } = options;
	const session = await openSession(connection, WHERE, signal);
	try {
		const { major } = await readServer(session);
		supportedMajor(major, WHERE);
		const pgDump = await toolPath(
			options.toolsDirectory ?? debianToolsDirectory,
			major,
			'pg_dump',
			WHERE,
		);
		const snapshot = await beginSnapshot(session);
		// Refused before the rows are counted, which reads every table.
		refuseUnreadable(
			await readDatabase(session, connection.database, { rows: false }),
		);
		const found = await readDatabase(session, connection.database);
		const manifest = JSON.stringify(manifestOf(found));
		yield { name: 'database', open: () => new Blob([manifest]).stream() };
		for (const section of ['pre-data', 'data', 'post-data'] as const) {
			if (signal?.aborted) throw aborted(WHERE);
			yield {
				name: section,
				open: () =>
					dumpStream({
						command: [
							pgDump,
							'--format=custom',
							'--compress=0',
							`--section=${section}`,
							`--snapshot=${snapshot}`,
							'--no-password',
							'--no-publications',
							'--no-subscriptions',
							'--no-security-labels',
						],
						env: toolEnv(connection),
						signal,
					}),
			};
		}
	} finally {
		await session.close();
	}
}

/**
 * A PostgreSQL database as a backup source: four entries, `database` (what it
 * holds, rows per table included), then `pre-data`, `data` and `post-data`,
 * the three `pg_dump` archives, all read from one exported snapshot.
 */
export function postgresSource(options: PostgresSourceOptions): BackupSource {
	checkConnection(options?.connection, WHERE);
	return {
		kind: 'postgres',
		entries: (_since, { signal } = {}) => entriesOf(options, signal),
	};
}
