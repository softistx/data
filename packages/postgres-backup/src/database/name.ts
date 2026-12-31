/** PostgreSQL cuts a longer name to this many bytes, naming another database. */
const MAX_BYTES = 63;

/** Refuses a name the server would not take as it is. */
export function checkDatabaseName(name: unknown, where: string): void {
	if (
		typeof name !== 'string' ||
		name.length === 0 ||
		name.includes('\0') ||
		Buffer.byteLength(name) > MAX_BYTES
	) {
		throw new TypeError(
			`${where}: database must be a name of 1 to ${MAX_BYTES} bytes`,
		);
	}
}
