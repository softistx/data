export type PostgresBackupErrorCode =
	/** The server cannot be reached, or closed the connection. */
	| 'CONNECTION'
	/** The server refused the login. */
	| 'AUTH'
	/** The server's certificate or name did not verify, or it offers no TLS. */
	| 'TLS'
	/** The server is older than 15 or newer than 19, or the target is older than the backed-up server. */
	| 'UNSUPPORTED_VERSION'
	/** `pg_dump` or `pg_restore` of the needed major is not there. */
	| 'TOOL_MISSING'
	/** The account lacks a right the backup or the restore needs. */
	| 'DENIED'
	/** An extension is not available on the target, or the account may not create it. */
	| 'EXTENSION'
	/** A role a row-level security policy names is not on the target. */
	| 'MISSING_ROLE'
	/** The target cannot hold the backed-up encoding or locale. */
	| 'ENCODING'
	/** The database to restore into already holds objects. */
	| 'NOT_EMPTY'
	/** An entry is not one this version wrote, or came out of order. */
	| 'MALFORMED'
	/** A query the backup or the restore runs failed. */
	| 'QUERY'
	/** `pg_dump` ended with an error. */
	| 'DUMP_FAILED'
	/** `pg_restore` ended with an error. */
	| 'RESTORE_FAILED'
	/** Not every entry of the backup was restored. */
	| 'INCOMPLETE'
	/** The restored database does not hold what the backup recorded. */
	| 'MISMATCH'
	/** The call was aborted. */
	| 'ABORTED';

export interface PostgresBackupErrorOptions {
	/** The server's five-character SQLSTATE, when a query or a login failed. */
	sqlState?: string | undefined;
	/** The tool's exit code, when `pg_dump` or `pg_restore` failed. */
	exitCode?: number | undefined;
	/** The names of the refused extensions, for `EXTENSION`. */
	extensions?: readonly string[] | undefined;
}

/**
 * What `@softistx/postgres-backup` throws, told apart by `code`. Its message
 * never holds a password, a row, or what a tool or the server printed: those
 * can quote data, and a backup error ends up in logs.
 */
export class PostgresBackupError extends Error {
	override readonly name = 'PostgresBackupError';
	readonly code: PostgresBackupErrorCode;
	readonly sqlState: string | undefined;
	readonly exitCode: number | undefined;
	/** On `EXTENSION`, every refused extension by name, in the backup's order. */
	readonly extensions: readonly string[] | undefined;

	constructor(
		message: string,
		code: PostgresBackupErrorCode,
		options?: PostgresBackupErrorOptions,
	) {
		super(message);
		this.code = code;
		this.sqlState = options?.sqlState;
		this.exitCode = options?.exitCode;
		this.extensions = options?.extensions;
	}
}

export const aborted = (where: string): PostgresBackupError =>
	new PostgresBackupError(`${where}: the call was aborted`, 'ABORTED');
