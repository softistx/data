import type { Session } from '../connection/client';
import { quoteName } from '../connection/quote';
import { PostgresBackupError } from '../errors';
import type { PostgresServer } from '../inspect/types';

const WHERE = 'postgresTarget';

/**
 * Checks that the account may act as `role`, by doing it: `SET ROLE` asks the
 * server's own rule, which from 16 on wants the SET option of the grant.
 * Returns the server with the rights the restore then has: a superuser acting
 * as an ordinary role is not one.
 */
export async function actingAs(
	session: Session,
	server: PostgresServer,
	role: string,
): Promise<PostgresServer> {
	const [found] = await session.query<{ superuser: boolean }>(
		'SELECT rolsuper AS superuser FROM pg_catalog.pg_roles WHERE rolname = $1',
		[role],
	);
	if (!found) {
		throw new PostgresBackupError(
			`${WHERE}: the role to restore as, ${quoteName(role)}, is not on the server`,
			'MISSING_ROLE',
		);
	}
	try {
		await session.query(`SET ROLE ${quoteName(role)}`);
	} catch (error) {
		if (!(error instanceof PostgresBackupError) || error.code !== 'DENIED') {
			throw error;
		}
		throw new PostgresBackupError(
			`${WHERE}: the account may not act as the role ${quoteName(role)}`,
			'DENIED',
			{ sqlState: error.sqlState },
		);
	}
	await session.query('RESET ROLE');
	return {
		...server,
		account: { ...server.account, superuser: found.superuser },
	};
}
