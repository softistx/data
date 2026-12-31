import { type Session, withSession } from '../connection/client';
import type { PostgresConnection } from '../connection/options';
import { quoteName } from '../connection/quote';
import { PostgresBackupError } from '../errors';
import type { PostgresBackupManifest } from '../format/manifest';
import { readLargeObjects, readTables } from '../inspect/catalog';
import { countRows, qualified } from '../inspect/database';

export interface PostgresRestoreCheck {
	tables: number;
	rows: number;
	largeObjects: number;
}

const mismatch = (what: string) =>
	new PostgresBackupError(`postgresTarget: ${what}`, 'MISMATCH');

const key = (t: { schema: string; name: string }) =>
	JSON.stringify([t.schema, t.name]);

/**
 * Counts inside the transaction, which is rolled back: a table that forces
 * row-level security on its owner has that lifted for the count alone.
 */
async function compare(
	session: Session,
	manifest: PostgresBackupManifest,
): Promise<PostgresRestoreCheck> {
	const there = new Map((await readTables(session)).map((t) => [key(t), t]));
	const wrong: string[] = [];
	let rows = 0;
	for (const table of manifest.tables) {
		const found = there.get(key(table));
		if (!found) {
			wrong.push(`${qualified(table)} is missing`);
			continue;
		}
		if (found.forced) {
			await session.query(
				`ALTER TABLE ${qualified(table)} NO FORCE ROW LEVEL SECURITY`,
			);
		}
		const counted = await countRows(session, table);
		rows += counted;
		if (counted !== table.rows) {
			wrong.push(
				`${qualified(table)} holds ${counted} rows, not ${table.rows}`,
			);
		}
	}
	const { total } = await readLargeObjects(session);
	if (total !== manifest.largeObjects) {
		wrong.push(`${total} large objects, not ${manifest.largeObjects}`);
	}
	if (wrong.length > 0) {
		const more = wrong.length > 10 ? `, and ${wrong.length - 10} more` : '';
		throw mismatch(`${wrong.slice(0, 10).join('; ')}${more}`);
	}
	return { tables: manifest.tables.length, rows, largeObjects: total };
}

/**
 * With a `role`, the count is made as that role: it owns the tables, so it
 * may lift a forced row-level security, whatever the account may do.
 */
export function compareRestored(
	connection: PostgresConnection,
	manifest: PostgresBackupManifest,
	{ role, signal }: { role?: string | undefined; signal?: AbortSignal | undefined },
): Promise<PostgresRestoreCheck> {
	const work = async (session: Session) => {
		await session.query('BEGIN');
		if (role !== undefined) {
			await session.query(`SET LOCAL ROLE ${quoteName(role)}`);
		}
		await session.query('SET LOCAL row_security = off');
		await session.query('SET LOCAL statement_timeout = 0');
		try {
			return await compare(session, manifest);
		} finally {
			await session.query('ROLLBACK').catch(() => undefined);
		}
	};
	return withSession(connection, 'postgresTarget', work, signal);
}
