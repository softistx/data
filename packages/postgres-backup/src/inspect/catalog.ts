import type { Session } from '../connection/client';
import type {
	PostgresExtension,
	PostgresLocale,
	PostgresRelation,
} from './types';

/** `n.nspname` is not a system schema. */
const USER_SCHEMA = `n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'`;

const notExtensions = (catalog: string, oid: string) =>
	`NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.deptype = 'e'
		AND d.classid = 'pg_catalog.${catalog}'::regclass AND d.objid = ${oid})`;

export async function readLocale(session: Session): Promise<PostgresLocale> {
	// As JSON, since the locale columns changed names between 15, 17 and 19.
	const [row] = await session.query<{ d: string }>(
		`SELECT (to_jsonb(d) || jsonb_build_object('encoding',
			pg_encoding_to_char(d.encoding)))::text AS d
		FROM pg_catalog.pg_database d WHERE datname = current_database()`,
	);
	const d = JSON.parse((row as { d: string }).d) as Record<
		string,
		string | null
	>;
	const provider =
		d['datlocprovider'] === 'i'
			? 'icu'
			: d['datlocprovider'] === 'b'
				? 'builtin'
				: 'libc';
	const locale = d['datlocale'] ?? d['daticulocale'] ?? undefined;
	return {
		encoding: d['encoding'] as string,
		collate: d['datcollate'] as string,
		ctype: d['datctype'] as string,
		provider,
		...(provider !== 'libc' && locale ? { locale } : {}),
		...(d['daticurules'] ? { icuRules: d['daticurules'] } : {}),
	};
}

export const readExtensions = (session: Session) =>
	session.query<PostgresExtension>(
		`SELECT e.extname AS name, e.extversion AS version, n.nspname AS schema
		FROM pg_catalog.pg_extension e
		JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
		ORDER BY e.extname`,
	);

export async function readSchemas(session: Session): Promise<string[]> {
	const rows = await session.query<{ name: string }>(
		`SELECT n.nspname AS name FROM pg_catalog.pg_namespace n
		WHERE ${USER_SCHEMA} AND ${notExtensions('pg_namespace', 'n.oid')}
		ORDER BY 1`,
	);
	return rows.map((row) => row.name);
}

export interface TableRow extends PostgresRelation {
	readable: boolean;
	filtered: boolean;
	forced: boolean;
}

/** Ordinary tables and partitions: where rows are. */
export const readTables = (session: Session) =>
	session.query<TableRow>(
		`SELECT n.nspname AS schema, c.relname AS name,
			has_schema_privilege(n.oid, 'USAGE')
				AND has_table_privilege(c.oid, 'SELECT') AS readable,
			row_security_active(c.oid) AS filtered,
			c.relrowsecurity AND c.relforcerowsecurity AS forced
		FROM pg_catalog.pg_class c
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relkind = 'r' AND c.relpersistence <> 't' AND ${USER_SCHEMA}
			AND ${notExtensions('pg_class', 'c.oid')}
		ORDER BY 1, 2`,
	);

/** Sequences and schemas the account may not read, which `pg_dump` needs too. */
export const readOtherUnreadable = (session: Session) =>
	session.query<PostgresRelation>(
		`SELECT n.nspname AS schema, c.relname AS name
		FROM pg_catalog.pg_class c
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relkind = 'S' AND c.relpersistence <> 't' AND ${USER_SCHEMA}
			AND NOT (has_schema_privilege(n.oid, 'USAGE')
				AND has_sequence_privilege(c.oid, 'SELECT'))
		UNION ALL
		SELECT n.nspname, '' FROM pg_catalog.pg_namespace n
		WHERE ${USER_SCHEMA} AND NOT has_schema_privilege(n.oid, 'USAGE')
		ORDER BY 1, 2`,
	);

export async function readLargeObjects(session: Session) {
	const [row] = await session.query<{ total: string; unreadable: string }>(
		`SELECT count(*)::text AS total, count(*) FILTER (WHERE NOT (
			pg_has_role(m.lomowner, 'USAGE')
			-- from 19, pg_read_all_data reads large objects too
			OR (current_setting('server_version_num')::int >= 190000
				AND pg_has_role('pg_read_all_data', 'USAGE'))
			OR EXISTS (
				SELECT 1 FROM aclexplode(m.lomacl) a WHERE a.privilege_type = 'SELECT'
					AND (a.grantee = 0 OR pg_has_role(a.grantee, 'USAGE')))
		))::text AS unreadable
		FROM pg_catalog.pg_largeobject_metadata m`,
	);
	const { total, unreadable } = row as { total: string; unreadable: string };
	return { total: Number(total), unreadable: Number(unreadable) };
}

export async function readRest(session: Session) {
	const roles = await session.query<{ name: string }>(
		`SELECT DISTINCT r.rolname AS name FROM pg_catalog.pg_policy p
		JOIN pg_catalog.pg_roles r ON r.oid = ANY (p.polroles) ORDER BY 1`,
	);
	const [row] = await session.query<{ triggers: string; owner: boolean }>(
		`SELECT (SELECT count(*) FROM pg_catalog.pg_event_trigger t
				WHERE ${notExtensions('pg_event_trigger', 't.oid')})::text AS triggers,
			pg_has_role(d.datdba, 'MEMBER') AS owner
		FROM pg_catalog.pg_database d WHERE d.datname = current_database()`,
	);
	const { triggers, owner } = row as { triggers: string; owner: boolean };
	return {
		policyRoles: roles.map((role) => role.name),
		eventTriggers: Number(triggers),
		ownerMember: owner,
	};
}
