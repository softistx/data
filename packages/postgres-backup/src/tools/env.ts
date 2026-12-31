import type { PostgresConnection } from '../connection/options';

/** Where OpenSSL looks for `sslrootcert=system`, when the host moved it. */
function systemStore(tls: PostgresConnection['tls']): Record<string, string> {
	const file = process.env['SSL_CERT_FILE'];
	return tls === 'verify-full' && file !== undefined
		? { SSL_CERT_FILE: file }
		: {};
}

/**
 * The whole environment `pg_dump` and `pg_restore` get: nothing of this
 * process's own, so no `PG*` variable of the host changes what they do. The
 * password travels here and never on a command line.
 */
export function toolEnv(
	connection: PostgresConnection,
): Record<string, string> {
	const tls = connection.tls ?? 'verify-full';
	return {
		PGHOST: connection.host,
		PGPORT: String(connection.port ?? 5432),
		PGUSER: connection.user,
		PGPASSWORD: connection.password,
		PGDATABASE: connection.database,
		PGPASSFILE: '/dev/null',
		PGCONNECT_TIMEOUT: '30',
		PGSSLMODE: tls === false ? 'disable' : 'verify-full',
		...(tls === false
			? {}
			: { PGSSLROOTCERT: tls === 'verify-full' ? 'system' : tls.ca }),
		...systemStore(tls),
		LC_ALL: 'C',
	};
}

/**
 * `pg_restore`'s environment. It sets its own `search_path` and timeouts once
 * connected, but not this one, which the database or the role can turn on and
 * which would refuse its first write. `pg_dump` needs nothing: it only reads.
 */
export const restoreEnv = (
	connection: PostgresConnection,
): Record<string, string> => ({
	...toolEnv(connection),
	PGOPTIONS: '-c default_transaction_read_only=off',
});

/** `database` as a `-d` argument that is a name and nothing else. */
export const databaseArgument = (database: string): string =>
	`dbname='${database.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
