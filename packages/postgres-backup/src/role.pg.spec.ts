import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	connectionOf,
	createDatabase,
	psql,
	role,
	startServer,
} from '../test/cluster';
import { rejection } from '../test/rejection';
import { repository } from '../test/servers.fixtures';
import { withSession } from './connection/client';
import { postgresSource, postgresTarget } from './index';

/** A name that only works quoted. */
const OWNER = 'Shop-Owner';
const PASSWORD = 'owner-pw';

/** Every kind of object a restore gives an owner to, and row-level security. */
const SOURCE = `
CREATE EXTENSION pgcrypto;
CREATE SCHEMA sales;
CREATE TYPE sales.state AS ENUM ('open', 'paid');
CREATE TABLE sales.orders (id serial PRIMARY KEY, state sales.state NOT NULL);
INSERT INTO sales.orders (state) VALUES ('open'), ('paid');
CREATE VIEW sales.paid AS SELECT * FROM sales.orders WHERE state = 'paid';
CREATE FUNCTION sales.total() RETURNS bigint LANGUAGE sql
	AS 'SELECT count(*) FROM sales.orders';
CREATE TABLE note (id int PRIMARY KEY, shown boolean NOT NULL);
INSERT INTO note VALUES (1, true), (2, false), (3, false);
ALTER TABLE note ENABLE ROW LEVEL SECURITY;
ALTER TABLE note FORCE ROW LEVEL SECURITY;
CREATE POLICY shown ON note USING (shown);
SELECT lo_from_bytea(0, 'a large object');
`;

/** The owner of everything in the database, one per kind of object. */
const OWNERS = `SELECT DISTINCT pg_get_userbyid(o) FROM (
	SELECT datdba AS o FROM pg_database WHERE datname = current_database()
	UNION ALL SELECT relowner FROM pg_class c JOIN pg_namespace n ON n.oid = relnamespace
		WHERE nspname IN ('public', 'sales')
	UNION ALL SELECT proowner FROM pg_proc p JOIN pg_namespace n ON n.oid = pronamespace
		WHERE nspname = 'sales'
	UNION ALL SELECT typowner FROM pg_type t JOIN pg_namespace n ON n.oid = typnamespace
		WHERE nspname = 'sales'
	UNION ALL SELECT nspowner FROM pg_namespace WHERE nspname = 'sales'
	UNION ALL SELECT extowner FROM pg_extension WHERE extname = 'pgcrypto'
	UNION ALL SELECT lomowner FROM pg_largeobject_metadata
) AS all_owners(o)`;

let repo: Awaited<ReturnType<typeof repository>>;
const ids = new Map<number, string>();
let account: { user: string; password: string };

const target = (major: number, database: string, more = {}) =>
	postgresTarget({
		connection: connectionOf(
			major,
			database,
			account.user,
			account.password,
		),
		role: OWNER,
		...more,
	});

const thereIs = async (major: number, database: string) =>
	(await psql(
		major,
		'postgres',
		`SELECT count(*) FROM pg_database WHERE datname = '${database}'`,
	)) === '1';

/** The restored database as its owner uses it. */
const asOwner = (major: number, database: string) =>
	withSession(
		connectionOf(major, database, OWNER, PASSWORD),
		'spec',
		async (session) => {
			const [made] = await session.query<{ id: number }>(
				"INSERT INTO sales.orders (state) VALUES ('open') RETURNING id",
			);
			const [seen] = await session.query<{ n: number; total: number }>(
				`SELECT (SELECT count(*)::int FROM note) AS n,
					sales.total()::int AS total`,
			);
			return { ...made, ...seen };
		},
	);

describe.skipIf(!process.env['POSTGRES_BACKUP_SERVERS'])(
	'a restore as a role',
	() => {
		beforeAll(async () => {
			repo = await repository();
			for (const major of [15, 19]) {
				await startServer(major);
				account = await role(major, 'restorer', 'CREATEDB');
				await psql(
					major,
					'postgres',
					`CREATE ROLE "${OWNER}" LOGIN PASSWORD '${PASSWORD}';
					GRANT "${OWNER}" TO ${account.user}`,
				);
				await createDatabase(major, 'owned');
				await psql(major, 'owned', SOURCE);
				const made = await repo.create(
					postgresSource({ connection: connectionOf(major, 'owned') }),
				);
				ids.set(major, made.id);
			}
		}, 120_000);
		afterAll(async () => repo?.remove());

		test.each([15, 19])(
			'on %i the role owns everything, and uses it',
			async (major) => {
				const to = target(major, 'given_back');
				await repo.restore(ids.get(major) as string, to);
				expect(await to.verify()).toEqual({
					tables: 2,
					rows: 5,
					largeObjects: 1,
				});
				expect(await psql(major, 'given_back', OWNERS)).toBe(OWNER);
				expect(await asOwner(major, 'given_back')).toEqual({
					id: 3,
					n: 1,
					total: 3,
				});
				// The count lifted the forced security and put it back.
				expect(
					await psql(
						major,
						'given_back',
						"SELECT relforcerowsecurity FROM pg_class WHERE relname = 'note'",
					),
				).toBe('t');
			},
			120_000,
		);

		test.each([15, 19])(
			'on %i a template is copied for the role',
			async (major) => {
				await createDatabase(major, 'prepared');
				await psql(major, 'prepared', 'CREATE EXTENSION pgcrypto');
				await psql(
					major,
					'postgres',
					'ALTER DATABASE prepared IS_TEMPLATE true',
				);
				const to = target(major, 'from_prepared', { template: 'prepared' });
				await repo.restore(ids.get(major) as string, to);
				await to.verify();
				expect(
					await psql(
						major,
						'postgres',
						`SELECT pg_get_userbyid(datdba) FROM pg_database
						WHERE datname = 'from_prepared'`,
					),
				).toBe(OWNER);
			},
			120_000,
		);

		test.each([15, 19])(
			'on %i a role the account is not in is DENIED before anything is made',
			async (major) => {
				await role(major, 'stranger');
				const to = target(major, 'never_made', { role: 'stranger' });
				expect(
					await rejection(repo.restore(ids.get(major) as string, to)),
				).toMatchObject({ code: 'DENIED', sqlState: '42501' });
				expect(await thereIs(major, 'never_made')).toBe(false);
				expect(to.created).toBe(false);
			},
			60_000,
		);

		test('a membership without SET, on 19, is DENIED too', async () => {
			await role(19, 'no_set');
			await psql(19, 'postgres', 'GRANT no_set TO restorer WITH SET FALSE');
			const to = target(19, 'never_made', { role: 'no_set' });
			expect(
				await rejection(repo.restore(ids.get(19) as string, to)),
			).toMatchObject({ code: 'DENIED' });
			expect(await thereIs(19, 'never_made')).toBe(false);
		}, 60_000);

		test('a role that is not on the server is MISSING_ROLE', async () => {
			const to = target(19, 'never_made', { role: 'nobody_here' });
			expect(
				await rejection(repo.restore(ids.get(19) as string, to)),
			).toMatchObject({ code: 'MISSING_ROLE' });
			expect(await thereIs(19, 'never_made')).toBe(false);
		}, 60_000);

		test('a materialized view over forced security needs a role that passes it', async () => {
			await createDatabase(19, 'viewed');
			await psql(
				19,
				'viewed',
				`CREATE TABLE note (id int);
				ALTER TABLE note ENABLE ROW LEVEL SECURITY;
				ALTER TABLE note FORCE ROW LEVEL SECURITY;
				CREATE POLICY none ON note USING (false);
				CREATE MATERIALIZED VIEW noted AS SELECT * FROM note`,
			);
			const { id } = await repo.create(
				postgresSource({ connection: connectionOf(19, 'viewed') }),
			);
			const plain = target(19, 'unseen');
			expect(await rejection(repo.restore(id, plain))).toMatchObject({
				code: 'RESTORE_FAILED',
			});
			await role(19, 'seeing', 'BYPASSRLS');
			await psql(19, 'postgres', 'GRANT seeing TO restorer');
			const seeing = target(19, 'seen', { role: 'seeing' });
			await repo.restore(id, seeing);
			await seeing.verify();
		}, 60_000);
	},
);
