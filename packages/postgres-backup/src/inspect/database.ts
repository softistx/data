import { type Session, withSession } from '../connection/client';
import {
	checkConnection,
	type PostgresConnection,
} from '../connection/options';
import { quoteName } from '../connection/quote';
import {
	readExtensions,
	readLargeObjects,
	readLocale,
	readOtherUnreadable,
	readRest,
	readSchemas,
	readTables,
	type TableRow,
} from './catalog';
import { readServer } from './server';
import type { PostgresInspection, PostgresTable } from './types';

export interface InspectOptions {
	/** Count each table's rows, exactly. `true` by default; it reads every table. */
	rows?: boolean | undefined;
	/** Ends the inspection with `ABORTED` and closes its connection. */
	signal?: AbortSignal | undefined;
}

export const qualified = (table: { schema: string; name: string }): string =>
	`${quoteName(table.schema)}.${quoteName(table.name)}`;

export async function countRows(
	session: Session,
	table: { schema: string; name: string },
): Promise<number> {
	const [row] = await session.query<{ n: string }>(
		`SELECT count(*)::text AS n FROM ONLY ${qualified(table)}`,
	);
	return Number((row as { n: string }).n);
}

async function counted(
	session: Session,
	tables: readonly TableRow[],
	rows: boolean,
): Promise<PostgresTable[]> {
	const out: PostgresTable[] = [];
	for (const { schema, name, readable, filtered } of tables) {
		const count = rows && readable && !filtered;
		out.push({
			schema,
			name,
			...(count ? { rows: await countRows(session, { schema, name }) } : {}),
		});
	}
	return out;
}

/** Reads a database over `session`, which holds whatever transaction it likes. */
export async function readDatabase(
	session: Session,
	database: string,
	options: InspectOptions = {},
): Promise<PostgresInspection> {
	const server = await readServer(session);
	const tables = await readTables(session);
	const others = await readOtherUnreadable(session);
	const objects = await readLargeObjects(session);
	const { ownerMember, ...rest } = await readRest(session);
	const unreadable = [
		...tables
			.filter((t) => !t.readable)
			.map(({ schema, name }) => ({ schema, name })),
		...others,
	];
	const rowSecurity = tables
		.filter((t) => t.filtered)
		.map(({ schema, name }) => ({ schema, name }));
	return {
		...server,
		...rest,
		database,
		account: {
			...server.account,
			ownerMember,
			unreadable,
			rowSecurity,
			unreadableLargeObjects: objects.unreadable,
			canReadEverything:
				unreadable.length === 0 &&
				rowSecurity.length === 0 &&
				objects.unreadable === 0,
		},
		locale: await readLocale(session),
		extensions: await readExtensions(session),
		schemas: await readSchemas(session),
		tables: await counted(session, tables, options.rows !== false),
		largeObjects: objects.total,
	};
}

/**
 * What a database holds and what the account may do with it, read in one
 * read-only transaction. It does not refuse an unsupported major or an
 * account that cannot read everything: it reports them.
 */
export async function inspectDatabase(
	connection: PostgresConnection,
	options: InspectOptions = {},
): Promise<PostgresInspection> {
	checkConnection(connection, 'inspectDatabase');
	return withSession(
		connection,
		'inspectDatabase',
		async (session) => {
			await session.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
			await session.query('SET LOCAL search_path = pg_catalog');
			return readDatabase(session, connection.database, options);
		},
		options.signal,
	);
}
