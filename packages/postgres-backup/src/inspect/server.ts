import { type Session, withSession } from '../connection/client';
import {
	checkConnection,
	type PostgresConnection,
} from '../connection/options';
import type { PostgresServer } from './types';

interface ServerRow {
	version: string;
	number: string;
	name: string;
	superuser: boolean;
	creates: boolean;
}

export async function readServer(session: Session): Promise<PostgresServer> {
	const [row] = await session.query<ServerRow>(
		`SELECT current_setting('server_version') AS version,
			current_setting('server_version_num') AS number,
			rolname AS name, rolsuper AS superuser,
			rolsuper OR rolcreatedb AS creates
		FROM pg_catalog.pg_roles WHERE rolname = current_user`,
	);
	const { version, number, name, superuser, creates } = row as ServerRow;
	return {
		major: Math.floor(Number(number) / 10_000),
		version,
		account: { name, superuser, canCreateDatabases: creates },
	};
}

/**
 * The server a connection reaches and what the account may do on it. Reads
 * only, and does not refuse an unsupported major.
 */
export async function inspectServer(
	connection: PostgresConnection,
	options: {
		/** Ends the inspection with `ABORTED` and closes its connection. */
		signal?: AbortSignal | undefined;
	} = {},
): Promise<PostgresServer> {
	checkConnection(connection, 'inspectServer');
	return withSession(connection, 'inspectServer', readServer, options.signal);
}
