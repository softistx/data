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
	},
);
