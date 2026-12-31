import { readFile } from 'node:fs/promises';
import { SQL } from 'bun';
import { aborted, PostgresBackupError } from '../errors';
import type { PostgresConnection } from './options';

/** One connection to one database: what each query is sent over. */
export interface Session {
	query<T = Record<string, unknown>>(
		sql: string,
		values?: unknown[],
	): Promise<T[]>;
	close(): Promise<void>;
}

/**
 * The system's certificate store, as libpq's `sslrootcert=system` finds it:
 * `SSL_CERT_FILE` when set, else Debian's bundle.
 */
const systemCa = () =>
	process.env['SSL_CERT_FILE'] ?? '/etc/ssl/certs/ca-certificates.crt';

async function tlsOf(connection: PostgresConnection) {
	const tls = connection.tls ?? 'verify-full';
	if (tls === false) return false;
	const path = tls === 'verify-full' ? systemCa() : tls.ca;
	let unread: unknown;
	const ca = await readFile(path, 'utf8').catch((error: unknown) => {
		unread = error;
		return undefined;
	});
	if (ca === undefined && tls !== 'verify-full') {
		throw new TypeError('connection.tls.ca cannot be read', { cause: unread });
	}
	return {
		rejectUnauthorized: true,
		serverName: connection.host,
		...(ca === undefined ? {} : { ca }),
	};
}

/**
 * Sent in the startup packet, so they hold from the first statement and win
 * over `ALTER DATABASE … SET` and `ALTER ROLE … SET`: names resolve in
 * `pg_catalog` alone, a restore may write, and no limit of the server's ends a
 * long read.
 */
const SESSION_SETTINGS = {
	search_path: 'pg_catalog',
	default_transaction_read_only: 'off',
	statement_timeout: '0',
	lock_timeout: '0',
	idle_in_transaction_session_timeout: '0',
};

/**
 * `transaction_timeout` is from PostgreSQL 17: a server before it refuses a
 * startup packet naming it, so it is set once connected, where it exists.
 */
const NO_TRANSACTION_TIMEOUT = `SELECT set_config(name, '0', false)
	FROM pg_catalog.pg_settings WHERE name = 'transaction_timeout'`;

const TLS_FAILURE = /certificate|CERT_|SELF_SIGNED|ALTNAME|SSL|TLS/i;

function codeOf(sqlState: string | undefined, error: unknown) {
	if (sqlState === '28P01' || sqlState === '28000') return 'AUTH';
	if (sqlState === '42501') return 'DENIED';
	if (sqlState === '3D000') return 'NO_DATABASE';
	if (sqlState !== undefined) return 'QUERY';
	const { code, message } = error as { code?: unknown; message?: unknown };
	return TLS_FAILURE.test(`${code} ${message}`) ? 'TLS' : 'CONNECTION';
}

/**
 * `error` as this package's, keeping the SQLSTATE and nothing the server said.
 * Only a failure with no SQLSTATE is kept as `cause`: what the server sends
 * can quote data.
 * Once the signal is aborted, the closed connection is what failed: `ABORTED`.
 */
function typed(
	error: unknown,
	where: string,
	signal: AbortSignal | undefined,
): PostgresBackupError {
	if (signal?.aborted) return aborted(where);
	if (error instanceof PostgresBackupError) return error;
	const errno = (error as { errno?: unknown } | null)?.errno;
	const sqlState =
		typeof errno === 'string' && /^[0-9A-Z]{5}$/.test(errno)
			? errno
			: undefined;
	const code = codeOf(sqlState, error);
	const what = {
		AUTH: 'the server refused the login',
		DENIED: 'the account lacks a right',
		NO_DATABASE: 'the database is not there',
		QUERY: 'a query failed',
		TLS: 'the TLS connection could not be verified',
		CONNECTION: 'the server cannot be reached',
	}[code];
	const state = sqlState === undefined ? '' : ` (SQLSTATE ${sqlState})`;
	return new PostgresBackupError(`${where}: ${what}${state}`, code, {
		sqlState,
		cause: sqlState === undefined ? error : undefined,
	});
}

/**
 * Opens one connection with Bun's own client and keeps to it, so a
 * transaction and its snapshot stay on it. An abort closes it at once.
 */
export async function openSession(
	connection: PostgresConnection,
	where: string,
	signal?: AbortSignal,
): Promise<Session> {
	if (signal?.aborted) throw aborted(where);
	const sql = new SQL({
		adapter: 'postgres',
		hostname: connection.host,
		port: connection.port ?? 5432,
		username: connection.user,
		password: connection.password,
		database: connection.database,
		tls: await tlsOf(connection),
		max: 1,
		idleTimeout: 0,
		maxLifetime: 0,
		connectionTimeout: 30,
		connection: SESSION_SETTINGS,
	});
	const shut = () => sql.close({ timeout: 0 }).catch(() => undefined);
	const onAbort = () => void shut();
	signal?.addEventListener('abort', onAbort, { once: true });
	try {
		if (signal?.aborted) throw aborted(where);
		const reserved = await sql.reserve();
		await reserved.unsafe(NO_TRANSACTION_TIMEOUT);
		return {
			async query<T>(text: string, values?: unknown[]) {
				try {
					return [...(await reserved.unsafe(text, values))] as T[];
				} catch (error) {
					throw typed(error, where, signal);
				}
			},
			async close() {
				signal?.removeEventListener('abort', onAbort);
				try {
					await reserved.release();
				} catch {
					// An aborted connection is already gone.
				}
				await shut();
			},
		};
	} catch (error) {
		signal?.removeEventListener('abort', onAbort);
		await shut();
		throw typed(error, where, signal);
	}
}

export async function withSession<T>(
	connection: PostgresConnection,
	where: string,
	work: (session: Session) => Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	const session = await openSession(connection, where, signal);
	try {
		return await work(session);
	} finally {
		await session.close();
	}
}
