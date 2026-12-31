import type { Session } from '../connection/client';
import { PostgresBackupError } from '../errors';
import type { PostgresBackupManifest } from '../format/manifest';
import { readLocale } from '../inspect/catalog';
import type { PostgresExtension, PostgresServer } from '../inspect/types';

const WHERE = 'postgresTarget';

export function refuseOlder(
	server: PostgresServer,
	manifest: PostgresBackupManifest,
): void {
	if (server.major < manifest.major) {
		throw new PostgresBackupError(
			`${WHERE}: the target is PostgreSQL ${server.major}, older than the ` +
				`backed-up ${manifest.major}`,
			'UNSUPPORTED_VERSION',
		);
	}
}

interface Available {
	name: string;
	trusted: boolean;
	superuser: boolean;
}

/**
 * Every extension of the backup is there already, in its schema, or the
 * account may create it: a superuser, or a trusted one. `installed` is what
 * the database, or its template, holds.
 */
export async function checkExtensions(
	session: Session,
	server: PostgresServer,
	manifest: PostgresBackupManifest,
	installed: readonly PostgresExtension[],
): Promise<void> {
	const rows = await session.query<Available>(
		`SELECT a.name, v.trusted, v.superuser
		FROM pg_catalog.pg_available_extensions a
		JOIN pg_catalog.pg_available_extension_versions v
			ON v.name = a.name AND v.version = a.default_version`,
	);
	const available = new Map(rows.map((row) => [row.name, row]));
	const refused = manifest.extensions.flatMap((wanted) => {
		const there = installed.find((e) => e.name === wanted.name);
		const found = available.get(wanted.name);
		let why: string | undefined;
		if (there) {
			if (there.schema !== wanted.schema) why = 'installed in another schema';
		} else if (!found) why = 'not available on the server';
		else if (!server.account.superuser && !found.trusted && found.superuser) {
			why = 'not trusted: the account may not create it';
		}
		return why === undefined ? [] : [{ name: wanted.name, why }];
	});
	if (refused.length > 0) {
		const list = refused.map((r) => `${r.name} (${r.why})`).join(', ');
		throw new PostgresBackupError(
			`${WHERE}: extensions the restore cannot have: ${list}`,
			'EXTENSION',
			{ extensions: refused.map((r) => r.name) },
		);
	}
}

/**
 * `pg_dump` writes the rows of an extension's configuration tables, such as
 * PostGIS's `spatial_ref_sys`, and they belong to whoever created the
 * extension: an account restoring into a template needs the right to write
 * them there. `role` is who writes them, when it is not the account.
 */
export async function checkExtensionData(
	session: Session,
	manifest: PostgresBackupManifest,
	role?: string,
): Promise<void> {
	const rows = await session.query<{ extension: string; relation: string }>(
		`SELECT e.extname AS extension, c.oid::regclass::text AS relation
		FROM pg_catalog.pg_extension e
		CROSS JOIN LATERAL pg_catalog.unnest(e.extconfig) AS config(oid)
		JOIN pg_catalog.pg_class c ON c.oid = config.oid
		WHERE NOT pg_catalog.has_table_privilege(
			COALESCE($1::text, current_user::text)::name, c.oid,
			CASE c.relkind WHEN 'S' THEN 'UPDATE' ELSE 'INSERT' END)
		ORDER BY 2`,
		[role ?? null],
	);
	const wanted = new Set(manifest.extensions.map((e) => e.name));
	const closed = rows
		.filter((row) => wanted.has(row.extension))
		.map((row) => row.relation);
	if (closed.length > 0) {
		throw new PostgresBackupError(
			`${WHERE}: the account may not write extension tables: ${closed.join(', ')}`,
			'DENIED',
		);
	}
}

export async function checkRights(
	session: Session,
	server: PostgresServer,
	manifest: PostgresBackupManifest,
): Promise<void> {
	if (manifest.eventTriggers > 0 && !server.account.superuser) {
		throw new PostgresBackupError(
			`${WHERE}: the backup holds event triggers, which only a superuser creates`,
			'DENIED',
		);
	}
	const rows = await session.query<{ name: string }>(
		'SELECT rolname AS name FROM pg_catalog.pg_roles',
	);
	const roles = new Set(rows.map((row) => row.name));
	const missing = manifest.policyRoles.filter((role) => !roles.has(role));
	if (missing.length > 0) {
		throw new PostgresBackupError(
			`${WHERE}: roles the row-level security policies name are not on the ` +
				`target: ${missing.join(', ')}`,
			'MISSING_ROLE',
		);
	}
}

/**
 * Indexes come with a table, and array and row types with their element or
 * relation: none is recorded as its extension's, so none is counted alone. A
 * composite type is the exception: the type is recorded, its relation is not.
 */
const ON_ITS_OWN = {
	pg_class: ` AND c.relkind NOT IN ('i', 'I', 'c')`,
	pg_proc: '',
	pg_type: ` AND (t.typrelid = 0 OR EXISTS (SELECT 1 FROM pg_catalog.pg_class r
		WHERE r.oid = t.typrelid AND r.relkind = 'c')) AND NOT EXISTS
		(SELECT 1 FROM pg_catalog.pg_type e WHERE e.typarray = t.oid)`,
} as const;

/** Refuses a database, or a template, of another encoding than the backup's. */
export async function refuseEncoding(
	session: Session,
	manifest: PostgresBackupManifest,
	what = 'the database',
): Promise<void> {
	const { encoding } = await readLocale(session);
	if (encoding !== manifest.locale.encoding) {
		throw new PostgresBackupError(
			`${WHERE}: ${what} is ${encoding}, the backed-up one ` +
				manifest.locale.encoding,
			'ENCODING',
		);
	}
}

/** Refuses a database holding anything a restore would not have put there. */
export async function refuseNotEmpty(
	session: Session,
	what = 'the database to restore into',
): Promise<void> {
	const own = (
		catalog: keyof typeof ON_ITS_OWN,
		alias: string,
		namespace: string,
	) =>
		`SELECT 1 FROM pg_catalog.${catalog} ${alias}
		JOIN pg_catalog.pg_namespace n ON n.oid = ${alias}.${namespace}
		WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
		AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.deptype = 'e'
			AND d.classid = 'pg_catalog.${catalog}'::regclass AND d.objid = ${alias}.oid)
		${ON_ITS_OWN[catalog]}`;
	const [row] = await session.query<{ found: boolean }>(
		`SELECT EXISTS (${own('pg_class', 'c', 'relnamespace')})
			OR EXISTS (${own('pg_proc', 'p', 'pronamespace')})
			OR EXISTS (${own('pg_type', 't', 'typnamespace')})
			OR EXISTS (SELECT 1 FROM pg_catalog.pg_largeobject_metadata) AS found`,
	);
	if (row?.found) {
		throw new PostgresBackupError(
			`${WHERE}: ${what} is not empty`,
			'NOT_EMPTY',
		);
	}
}
