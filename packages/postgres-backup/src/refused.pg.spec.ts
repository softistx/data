import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	connectionOf,
	createDatabase,
	limited,
	psql,
	role,
	startServer,
} from '../test/cluster';
import { rejection } from '../test/rejection';
import { repository } from '../test/servers.fixtures';
import { openSession, withSession } from './connection/client';
import { postgresSource, postgresTarget } from './index';

let repo: Awaited<ReturnType<typeof repository>>;
let id: string;
let account: { user: string; password: string };

const restore = (major: number, database: string, as = account) => {
	const target = postgresTarget({
		connection: connectionOf(major, database, as.user, as.password),
	});
	return { target, done: () => repo.restore(id, target) };
};

/** Whether `database` is on the server of 17. */
const thereIs = async (database: string) =>
	(await psql(
		17,
		'postgres',
		`SELECT count(*) FROM pg_database WHERE datname = '${database}'`,
	)) === '1';

const fromTemplate = (database: string, template: string) =>
	postgresTarget({
		connection: connectionOf(17, database, account.user, account.password),
		template,
	});

describe.skipIf(!process.env['POSTGRES_BACKUP_SERVERS'])(
	'what a restore refuses or finds out',
	() => {
		beforeAll(async () => {
			repo = await repository();
			for (const major of [17, 18]) await startServer(major);
			account = await limited(17);
			await limited(18);
			await role(17, 'policy_reader');
			await createDatabase(17, 'guarded');
			await psql(
				17,
				'guarded',
				`CREATE TABLE note (id int PRIMARY KEY, owner name);
				ALTER TABLE note ENABLE ROW LEVEL SECURITY;
				CREATE POLICY own ON note TO policy_reader USING (owner = current_user);
				INSERT INTO note VALUES (1, 'a'), (2, 'b')`,
			);
			id = (
				await repo.create(
					postgresSource({ connection: connectionOf(17, 'guarded') }),
				)
			).id;
		}, 120_000);
		afterAll(async () => repo?.remove());

		test('a role a policy names, absent from the server, is MISSING_ROLE', async () => {
			const error = await rejection(restore(18, 'no_role').done());
			expect(String(error)).toContain('policy_reader');
			expect(error).toMatchObject({ code: 'MISSING_ROLE' });
		}, 60_000);

		test('a database of another encoding is ENCODING', async () => {
			await createDatabase(
				17,
				'latin',
				`OWNER ${account.user} TEMPLATE template0 ENCODING 'LATIN1' LOCALE 'C'`,
			);
			expect(await rejection(restore(17, 'latin').done())).toMatchObject({
				code: 'ENCODING',
			});
		}, 60_000);

		test('rows changed after the restore are a MISMATCH', async () => {
			const { target, done } = restore(17, 'changed');
			await done();
			await target.verify();
			await psql(17, 'changed', `INSERT INTO note VALUES (3, 'c')`);
			expect(await rejection(target.verify())).toMatchObject({
				code: 'MISMATCH',
			});
		}, 60_000);

		test('event triggers without a superuser are DENIED', async () => {
			await createDatabase(17, 'watched');
			await psql(
				17,
				'watched',
				`CREATE FUNCTION seen() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN END';
				CREATE EVENT TRIGGER watch ON ddl_command_end EXECUTE FUNCTION seen()`,
			);
			const made = await repo.create(
				postgresSource({ connection: connectionOf(17, 'watched') }),
			);
			const target = postgresTarget({
				connection: connectionOf(
					17,
					'unwatched',
					account.user,
					account.password,
				),
			});
			expect(await rejection(repo.restore(made.id, target))).toMatchObject({
				code: 'DENIED',
			});
		}, 60_000);

		test('a template that is not empty is refused before the database is made', async () => {
			await createDatabase(17, 'full_template');
			await psql(17, 'full_template', 'CREATE TABLE left_over (id int)');
			const target = fromTemplate('from_full', 'full_template');
			const error = await rejection(repo.restore(id, target));
			expect(String(error)).toContain('full_template');
			expect(error).toMatchObject({ code: 'NOT_EMPTY' });
			expect(await thereIs('from_full')).toBe(false);
		}, 60_000);

		test('a template of another encoding is refused before the database is made', async () => {
			await createDatabase(
				17,
				'latin_template',
				`TEMPLATE template0 ENCODING 'LATIN1' LOCALE 'C'`,
			);
			const target = fromTemplate('from_latin', 'latin_template');
			const error = await rejection(repo.restore(id, target));
			expect(String(error)).toContain('latin_template');
			expect(error).toMatchObject({ code: 'ENCODING' });
			expect(await thereIs('from_latin')).toBe(false);
		}, 60_000);

		test('extensions in another schema are named, in the backup order', async () => {
			await createDatabase(17, 'words');
			await psql(
				17,
				'words',
				'CREATE EXTENSION citext; CREATE EXTENSION pg_trgm',
			);
			await createDatabase(17, 'moved', `OWNER ${account.user}`);
			await psql(
				17,
				'moved',
				`CREATE SCHEMA other; CREATE EXTENSION citext SCHEMA other;
				CREATE EXTENSION pg_trgm SCHEMA other`,
			);
			const made = await repo.create(
				postgresSource({ connection: connectionOf(17, 'words') }),
			);
			const { target } = restore(17, 'moved');
			const error = await rejection(repo.restore(made.id, target));
			expect(error).toMatchObject({
				code: 'EXTENSION',
				extensions: ['citext', 'pg_trgm'],
			});
		}, 60_000);

		test('an abort during a query is ABORTED', async () => {
			const signal = AbortSignal.timeout(500);
			const error = await rejection(
				withSession(
					connectionOf(17, 'postgres'),
					'where',
					(session) => session.query('SELECT pg_sleep(20)'),
					signal,
				),
			);
			expect(error).toMatchObject({ code: 'ABORTED' });
		}, 10_000);

		test('verify is stopped by its signal, before or while it counts', async () => {
			const { target, done } = restore(17, 'counted');
			await done();
			const early = target.verify({ signal: AbortSignal.abort() });
			expect(await rejection(early)).toMatchObject({ code: 'ABORTED' });
			const lock = await openSession(connectionOf(17, 'counted'), 'lock');
			try {
				await lock.query('BEGIN');
				await lock.query('LOCK TABLE public.note IN ACCESS EXCLUSIVE MODE');
				const signal = AbortSignal.timeout(500);
				const late = target.verify({ signal });
				expect(await rejection(late)).toMatchObject({ code: 'ABORTED' });
			} finally {
				await lock.close();
			}
		}, 60_000);
	},
);
