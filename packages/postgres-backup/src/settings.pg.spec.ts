import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	connectionOf,
	createDatabase,
	plainDump,
	psql,
	role,
	startServer,
} from '../test/cluster';
import { repository } from '../test/servers.fixtures';
import { withSession } from './connection/client';
import type { PostgresConnection } from './connection/options';
import {
	inspectDatabase,
	inspectServer,
	postgresSource,
	postgresTarget,
	SUPPORTED_MAJORS,
} from './index';

/**
 * Functions and an operator that answer wrongly, in `public`: whoever resolves
 * an unqualified name through a path naming `public` first gets these. The
 * table is large enough that counting it takes more than the statement limit.
 */
const SHADOWED = `
CREATE FUNCTION public.current_setting(text) RETURNS text LANGUAGE sql AS $$ SELECT '0'::text $$;
CREATE FUNCTION public.pg_encoding_to_char(integer) RETURNS name LANGUAGE sql AS $$ SELECT 'nothing'::name $$;
CREATE FUNCTION public.never(name, name) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE OPERATOR public.= (leftarg = name, rightarg = name, function = public.never);
CREATE TABLE public.entry (id int PRIMARY KEY, note text NOT NULL);
INSERT INTO public.entry SELECT n, md5(n::text) FROM generate_series(1, 1000000) n;
CREATE MATERIALIZED VIEW public.total AS SELECT pg_catalog.count(*) AS n FROM public.entry;
`;

/** Settings that would make a backup or a restore resolve wrongly, or fail. */
const hostile = (major: number): [string, string][] => [
	['search_path', 'public, pg_catalog'],
	['default_transaction_read_only', 'on'],
	['statement_timeout', "'20ms'"],
	['lock_timeout', "'20ms'"],
	['idle_in_transaction_session_timeout', "'20ms'"],
	...(major >= 17
		? [['transaction_timeout', "'20ms'"] as [string, string]]
		: []),
];

const alter = (major: number, what: string) =>
	psql(
		major,
		'postgres',
		hostile(major)
			.map(([name, value]) => `ALTER ${what} SET ${name} = ${value};`)
			.join('\n'),
	);

/** What a session of this package has, on its very first statement. */
const settingsOf = (connection: PostgresConnection) =>
	withSession(connection, 'spec', async (session) => {
		const rows = await session.query<{
			name: string;
			setting: string;
			source: string;
		}>(
			`SELECT name, setting, source FROM pg_catalog.pg_settings WHERE name OPERATOR(pg_catalog.=) ANY
			('{search_path,default_transaction_read_only,statement_timeout,lock_timeout,idle_in_transaction_session_timeout,transaction_timeout}')`,
		);
		return Object.fromEntries(
			rows.map((row) => [row.name, [row.setting, row.source]]),
		);
	});

let repo: Awaited<ReturnType<typeof repository>>;

/** A database and an account, each carrying the hostile settings. */
async function hostileShop(major: number) {
	await startServer(major);
	const account = await role(major, 'backup_hostile', 'CREATEDB BYPASSRLS');
	await psql(major, 'postgres', `GRANT pg_read_all_data TO ${account.user}`);
	await createDatabase(major, 'hostile');
	await psql(major, 'hostile', SHADOWED);
	await createDatabase(major, 'settings_prepared', `OWNER ${account.user}`);
	await alter(major, 'DATABASE hostile');
	await alter(major, 'DATABASE settings_prepared');
	await alter(major, `ROLE ${account.user}`);
	return account;
}

describe.skipIf(!process.env['POSTGRES_BACKUP_SERVERS'])(
	'a database and a role with their own settings',
	() => {
		beforeAll(async () => {
			repo = await repository();
		});
		afterAll(async () => repo?.remove());

		test.each([...SUPPORTED_MAJORS])(
			'of %i are inspected, backed up and restored',
			async (major) => {
				const { user, password } = await hostileShop(major);
				const from = connectionOf(major, 'hostile', user, password);

				expect(await settingsOf(from)).toEqual({
					search_path: ['pg_catalog', 'client'],
					default_transaction_read_only: ['off', 'client'],
					statement_timeout: ['0', 'client'],
					lock_timeout: ['0', 'client'],
					idle_in_transaction_session_timeout: ['0', 'client'],
					...(major >= 17 ? { transaction_timeout: ['0', 'session'] } : {}),
				});
				expect((await inspectServer(from)).major).toBe(major);
				const inspection = await inspectDatabase(from);
				expect(inspection.locale.encoding).toBe('UTF8');
				expect(inspection.tables).toEqual([
					{ schema: 'public', name: 'entry', rows: 1_000_000 },
				]);

				const made = await repo.create(postgresSource({ connection: from }));
				for (const database of ['settings_prepared', 'settings_fresh']) {
					const target = postgresTarget({
						connection: connectionOf(major, database, user, password),
					});
					await repo.restore(made.id, target);
					expect((await target.verify()).rows).toBe(1_000_000);
					expect(await plainDump(major, database)).toBe(
						await plainDump(major, 'hostile'),
					);
				}
			},
			240_000,
		);
	},
);
