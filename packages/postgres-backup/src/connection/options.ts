import { isAbsolute } from 'node:path';

/**
 * How the server's certificate is checked. `'verify-full'` (the default)
 * verifies the chain against the system's certificate store and the host
 * name; `{ ca }` verifies against that PEM file instead; `false` sends
 * everything, the password included, in the clear.
 */
export type PostgresTls = 'verify-full' | { ca: string } | false;

export interface PostgresConnection {
	/** A host name or address. A Unix socket is not supported. */
	host: string;
	/** 5432 by default. */
	port?: number | undefined;
	user: string;
	password: string;
	database: string;
	/** `'verify-full'` by default. */
	tls?: PostgresTls | undefined;
}

const text = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && !value.includes('\0');

/** Refuses a connection that is not whole, naming the field and never a value. */
export function checkConnection(
	connection: PostgresConnection,
	where: string,
): void {
	const given = (connection ?? {}) as Partial<PostgresConnection>;
	for (const field of ['host', 'user', 'database'] as const) {
		if (!text(given[field])) {
			throw new TypeError(`${where}: connection.${field} must be a string`);
		}
	}
	const { host, port, password, tls } = given;
	if (host?.startsWith('/') || host?.includes(',')) {
		throw new TypeError(
			`${where}: connection.host must be one host, not a socket`,
		);
	}
	if (typeof password !== 'string' || password.includes('\0')) {
		throw new TypeError(`${where}: connection.password must be a string`);
	}
	if (
		port !== undefined &&
		!(Number.isInteger(port) && port > 0 && port < 65536)
	) {
		throw new TypeError(`${where}: connection.port must be a port number`);
	}
	const ca = typeof tls === 'object' && tls !== null ? tls.ca : undefined;
	if (
		tls !== undefined &&
		tls !== false &&
		tls !== 'verify-full' &&
		!(text(ca) && isAbsolute(ca))
	) {
		throw new TypeError(
			`${where}: connection.tls must be 'verify-full', false or { ca: an absolute path }`,
		);
	}
}
