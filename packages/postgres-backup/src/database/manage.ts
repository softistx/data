import { type Session, withSession } from '../connection/client';
import {
	checkConnection,
	type PostgresConnection,
} from '../connection/options';
import { quoteName } from '../connection/quote';
import { checkDatabaseName } from './name';

export interface DatabaseOptions {
	/** The database connected to for the question or the drop. `postgres` by default. */
	maintenanceDatabase?: string | undefined;
	/** Ends the call with `ABORTED` and closes the connection. */
	signal?: AbortSignal | undefined;
}

export interface DropDatabaseOptions extends DatabaseOptions {
	/**
	 * End the other sessions on the database first (`WITH (FORCE)`); the
	 * account needs the right to signal them. `false` by default.
	 */
	force?: boolean | undefined;
}

/** Never dropped, whoever asks. */
const RESERVED = ['postgres', 'template0', 'template1'];

async function thereIs(session: Session, database: string): Promise<boolean> {
	const found = await session.query(
		'SELECT 1 FROM pg_catalog.pg_database WHERE datname = $1',
		[database],
	);
	return found.length > 0;
}

/**
 * `work` on a connection to the maintenance database, so that the database
 * in `connection` need not be there.
 */
function onServer<T>(
	connection: PostgresConnection,
	options: DatabaseOptions,
	where: string,
	work: (session: Session) => Promise<T>,
): Promise<T> {
	const database = options.maintenanceDatabase ?? 'postgres';
	return withSession({ ...connection, database }, where, work, options.signal);
}

/** Whether `database` is on the server `connection` reaches. */
export async function databaseExists(
	connection: PostgresConnection,
	database: string,
	options: DatabaseOptions = {},
): Promise<boolean> {
	const where = 'databaseExists';
	checkConnection(connection, where);
	checkDatabaseName(database, where);
	return onServer(connection, options, where, (session) =>
		thereIs(session, database),
	);
}

/**
 * **Destroys `database` and everything in it; nothing brings it back.**
 * `false` when it was not there. It refuses the database named in
 * `connection`, the maintenance database, `postgres` and the templates.
 * The account must own the database. An abort while the server is dropping
 * leaves the outcome unknown: ask `databaseExists`.
 */
export async function dropDatabase(
	connection: PostgresConnection,
	database: string,
	options: DropDatabaseOptions = {},
): Promise<boolean> {
	const where = 'dropDatabase';
	checkConnection(connection, where);
	checkDatabaseName(database, where);
	if (
		database === connection.database ||
		database === options.maintenanceDatabase ||
		RESERVED.includes(database)
	) {
		throw new TypeError(
			`${where}: it does not drop the connection's own database, the ` +
				'maintenance database, postgres or a template',
		);
	}
	const force = options.force ? ' WITH (FORCE)' : '';
	return onServer(connection, options, where, async (session) => {
		if (!(await thereIs(session, database))) return false;
		await session.query(
			`DROP DATABASE IF EXISTS ${quoteName(database)}${force}`,
		);
		return true;
	});
}
