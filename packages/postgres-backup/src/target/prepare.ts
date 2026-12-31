import { type Session, withSession } from '../connection/client';
import type { PostgresConnection } from '../connection/options';
import { quoteName } from '../connection/quote';
import { aborted, PostgresBackupError } from '../errors';
import type { PostgresBackupManifest } from '../format/manifest';
import { readExtensions, readSchemas } from '../inspect/catalog';
import { readServer } from '../inspect/server';
import type { PostgresServer } from '../inspect/types';
import { supportedMajor } from '../tools/locate';
import { createDatabase, createStatement } from './create';
import type { Present } from './list';
import {
	checkExtensionData,
	checkExtensions,
	checkRights,
	refuseEncoding,
	refuseNotEmpty,
	refuseOlder,
} from './preflight';
import { actingAs } from './role';

export interface Destination {
	connection: PostgresConnection;
	maintenanceDatabase: string;
	template?: string | undefined;
	/** The role that owns what is restored. */
	role?: string | undefined;
	/** Refuse a database that is already there. */
	mustCreate?: boolean | undefined;
	/** Called once the server has confirmed it created the database. */
	created(): void;
	signal?: AbortSignal | undefined;
}

export interface Prepared {
	major: number;
	present: Present;
}

const WHERE = 'postgresTarget';

/**
 * The extensions of the database, or of the template it will be made from,
 * once their tables are writable. A `template` is also checked here to be
 * empty and of the backup's encoding: after `CREATE DATABASE` is too late.
 */
const installedIn = (
	to: Destination,
	database: string,
	manifest: PostgresBackupManifest,
	template: boolean,
) =>
	withSession(
		{ ...to.connection, database },
		WHERE,
		async (session) => {
			if (template) {
				const what = `the template ${quoteName(database)}`;
				await refuseNotEmpty(session, what);
				await refuseEncoding(session, manifest, what);
			}
			await checkExtensionData(session, manifest, to.role);
			return readExtensions(session);
		},
		to.signal,
	);

const alreadyThere = (sqlState?: string) =>
	new PostgresBackupError(
		`${WHERE}: the database is already there, and this restore has to create it`,
		'EXISTS',
		{ sqlState },
	);

/**
 * `CREATE DATABASE`, over a connection the signal does not close: an abort
 * in the middle would leave nobody knowing whether the database was made.
 */
async function create(to: Destination, statement: string): Promise<void> {
	if (to.signal?.aborted) throw aborted(WHERE);
	const admin = { ...to.connection, database: to.maintenanceDatabase };
	try {
		await withSession(admin, WHERE, (session) =>
			createDatabase(session, statement),
		);
	} catch (error) {
		const state =
			error instanceof PostgresBackupError ? error.sqlState : undefined;
		// Made by someone else since it was looked for.
		if (to.mustCreate && (state === '42P04' || state === '23505')) {
			throw alreadyThere(state);
		}
		throw error;
	}
	to.created();
}

/** Everything that can be refused is, before the database is created or written. */
async function check(
	admin: Session,
	to: Destination,
	manifest: PostgresBackupManifest,
): Promise<{ server: PostgresServer; exists: boolean }> {
	const account = await readServer(admin);
	supportedMajor(account.major, WHERE);
	refuseOlder(account, manifest);
	// What follows asks what the restore may do, as the role it runs as.
	const server =
		to.role === undefined ? account : await actingAs(admin, account, to.role);
	await checkRights(admin, server, manifest);
	const [found] = await admin.query<{ n: number }>(
		'SELECT 1 AS n FROM pg_catalog.pg_database WHERE datname = $1',
		[to.connection.database],
	);
	const exists = found !== undefined;
	if (exists && to.mustCreate) throw alreadyThere();
	if (!exists && !server.account.canCreateDatabases) {
		throw new PostgresBackupError(
			`${WHERE}: the database is not there and the account may not create it`,
			'DENIED',
		);
	}
	const from = exists ? to.connection.database : to.template;
	const installed =
		from === undefined ? [] : await installedIn(to, from, manifest, !exists);
	// A database from template0 holds plpgsql and nothing else.
	const assumed =
		from === undefined
			? [{ name: 'plpgsql', version: '', schema: 'pg_catalog' }]
			: installed;
	await checkExtensions(admin, server, manifest, assumed);
	return { server, exists };
}

async function inDatabase(
	to: Destination,
	manifest: PostgresBackupManifest,
): Promise<Present> {
	return withSession(
		to.connection,
		WHERE,
		async (session) => {
			await refuseNotEmpty(session);
			await refuseEncoding(session, manifest);
			const there = await readSchemas(session);
			const extensions = await readExtensions(session);
			return {
				extensions: extensions.map((e) => e.name),
				schemas: there.filter((name) => manifest.schemas.includes(name)),
				allSchemas: manifest.schemas,
			};
		},
		to.signal,
	);
}

/** Checks the target, creating the database when it is not there. */
export async function prepare(
	to: Destination,
	manifest: PostgresBackupManifest,
	findTool: (major: number) => Promise<string>,
): Promise<Prepared> {
	const admin = { ...to.connection, database: to.maintenanceDatabase };
	const { major, exists } = await withSession(
		admin,
		WHERE,
		async (session) => {
			const { server, exists } = await check(session, to, manifest);
			await findTool(server.major);
			return { major: server.major, exists };
		},
		to.signal,
	);
	if (!exists) {
		const statement =
			to.template === undefined
				? createStatement(to.connection.database, manifest.locale)
				: `CREATE DATABASE ${quoteName(to.connection.database)} ` +
					`TEMPLATE ${quoteName(to.template)}`;
		const owner =
			to.role === undefined ? '' : ` OWNER ${quoteName(to.role)}`;
		await create(to, `${statement}${owner}`);
	}
	return { major, present: await inDatabase(to, manifest) };
}
