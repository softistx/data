import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	connectionOf,
	createDatabase,
	limited,
	psql,
	startServer,
} from '../test/cluster';
import { rejection } from '../test/rejection';
import { openSession } from './connection/client';
import {
	databaseExists,
	dropDatabase,
	generateKeyFile,
	inspectDatabase,
	type PostgresBackups,
	type PostgresBackupsOptions,
	postgresBackups,
	postgresSource,
	postgresTarget,
} from './index';

const MAJOR = 17;
let folder: string;
let account: { user: string; password: string };

const as = (database: string) =>
	connectionOf(MAJOR, database, account.user, account.password);

/** A binding on `database`, with a repository of its own. */
const bind = (database: string, more: Partial<PostgresBackupsOptions> = {}) =>
	postgresBackups({
		connection: as(database),
		repository: join(folder, `${database}-${more.name ?? 'repo'}`),
		keyFile: join(folder, 'backup.key'),
		...more,
	});

const drills = async () =>
	Number(
		await psql(
			MAJOR,
			'postgres',
			`SELECT count(*) FROM pg_database WHERE datname LIKE 'nxgt\\_drill\\_%'`,
		),
	);

/** A database whose rows do not go back into a drill: its check refuses them. */
async function awkward(database: string, check: string): Promise<void> {
	await createDatabase(MAJOR, database);
	await psql(
		MAJOR,
		database,
		`CREATE TABLE picky (id int CHECK (${check}));
		INSERT INTO picky VALUES (1)`,
	);
}

describe.skipIf(!process.env['POSTGRES_BACKUP_SERVERS'])(
	'postgresBackups',
	() => {
		let shop: PostgresBackups;

		beforeAll(async () => {
			folder = await mkdtemp(join(tmpdir(), 'pgbackup-binding-'));
			await startServer(MAJOR);
			account = await limited(MAJOR);
			await generateKeyFile(join(folder, 'backup.key'));
			await createDatabase(MAJOR, 'bound_shop');
			await psql(
				MAJOR,
				'bound_shop',
				`CREATE TABLE customer (id int PRIMARY KEY, name text);
				INSERT INTO customer VALUES (1, 'a'), (2, 'b')`,
			);
			shop = bind('bound_shop', { keep: { last: 2 } });
		}, 120_000);
		afterAll(async () => {
			if (folder) await rm(folder, { recursive: true, force: true });
		});

		test('with no backup yet, drill and restore are NOT_FOUND', async () => {
			for (const call of [shop.drill(), shop.restore({ into: 'nothing' })]) {
				expect(await rejection(call)).toMatchObject({ code: 'NOT_FOUND' });
			}
			expect(await databaseExists(as('bound_shop'), 'nothing')).toBe(false);
		}, 60_000);

		test('run backs up, reads back and rotates', async () => {
			const first = await shop.run();
			expect(first.removed).toEqual([]);
			expect(first.entries).toBeGreaterThan(0);
			const second = await shop.run();
			const third = await shop.run();
			expect(third.removed).toEqual([first.id]);
			const kept = (await shop.list()).map((backup) => backup.id);
			expect(kept).toEqual([second.id, third.id]);
		}, 120_000);

		test('drill counts the newest backup and leaves no database', async () => {
			const newest = (await shop.list()).at(-1)?.id;
			const report = await shop.drill();
			expect(report).toEqual({
				id: newest as string,
				tables: 1,
				rows: 2,
				largeObjects: 0,
			});
			expect(await drills()).toBe(0);
		}, 60_000);

		test('restore creates the database, from the backup asked for', async () => {
			const [oldest] = await shop.list();
			const report = await shop.restore({
				into: 'bound_copy',
				at: oldest?.createdAt,
			});
			expect(report).toMatchObject({
				id: oldest?.id as string,
				database: 'bound_copy',
				rows: 2,
			});
			const names = await psql(
				MAJOR,
				'bound_copy',
				`SELECT string_agg(name, ',' ORDER BY id) FROM customer`,
			);
			expect(names).toBe('a,b');
		}, 60_000);

		test('restore into a database that exists is EXISTS, and writes nothing', async () => {
			await createDatabase(MAJOR, 'already_there', `OWNER ${account.user}`);
			for (const into of ['already_there', 'bound_shop', as('bound_copy')]) {
				const error = await rejection(shop.restore({ into }));
				expect(error).toMatchObject({ code: 'EXISTS' });
			}
			const tables = await psql(
				MAJOR,
				'already_there',
				`SELECT count(*) FROM pg_tables WHERE schemaname = 'public'`,
			);
			expect(tables).toBe('0');
		}, 60_000);

		test('a drill that fails drops its database and reports its own error', async () => {
			await awkward(
				'refusing',
				`current_database() NOT LIKE 'nxgt\\_drill\\_%'`,
			);
			const backups = bind('refusing');
			await backups.run();
			const error = await rejection(backups.drill());
			expect(error).toMatchObject({ code: 'RESTORE_FAILED' });
			expect(await drills()).toBe(0);
		}, 60_000);

		test('a failed restore leaves the database it created', async () => {
			await awkward('partial', `current_database() <> 'partial_copy'`);
			const backups = bind('partial');
			await backups.run();
			const error = await rejection(backups.restore({ into: 'partial_copy' }));
			expect(error).toMatchObject({ code: 'RESTORE_FAILED' });
			expect(await databaseExists(as('bound_shop'), 'partial_copy')).toBe(true);
		}, 60_000);

		test('an aborted drill is ABORTED and drops its database', async () => {
			await awkward(
				'slow',
				`current_database() NOT LIKE 'nxgt\\_drill\\_%' OR pg_sleep(60)::text IS NOT NULL`,
			);
			const backups = bind('slow');
			await backups.run();
			const controller = new AbortController();
			const drilled = rejection(backups.drill({ signal: controller.signal }));
			for (let tries = 0; tries < 200 && (await drills()) === 0; tries += 1) {
				await Bun.sleep(100);
			}
			expect(await drills()).toBe(1);
			controller.abort();
			expect(await drilled).toMatchObject({ code: 'ABORTED' });
			expect(await drills()).toBe(0);
		}, 60_000);

		test('a drill never drops a database it did not create', async () => {
			const uuid = '00000000-0000-4000-8000-000000000000';
			const taken = `nxgt_drill_${uuid.replaceAll('-', '')}`;
			await createDatabase(MAJOR, taken, `OWNER ${account.user}`);
			const spy = spyOn(crypto, 'randomUUID').mockReturnValue(uuid);
			try {
				const error = await rejection(shop.drill());
				expect(error).toMatchObject({ code: 'EXISTS' });
			} finally {
				spy.mockRestore();
			}
			expect(await databaseExists(as('bound_shop'), taken)).toBe(true);
			expect(await dropDatabase(as('bound_shop'), taken)).toBe(true);
		}, 60_000);

		test('of two restores creating one database, one is EXISTS', async () => {
			const results = await Promise.allSettled([
				shop.restore({ into: 'raced' }),
				shop.restore({ into: 'raced' }),
			]);
			const failed = results.filter((r) => r.status === 'rejected');
			expect(failed).toHaveLength(1);
			expect(failed[0]?.reason).toMatchObject({ code: 'EXISTS' });
		}, 60_000);

		test('a target says whether it created the database', async () => {
			const made = await shop.restore({ into: 'created_once' });
			const { backups, keys } = await shop.binding();
			const restore = async (database: string, mustCreate: boolean) => {
				const target = postgresTarget({
					connection: as(database),
					mustCreate,
				});
				await backups.restore(made.id, target, {
					identities: [keys.identity],
				});
				return target.created;
			};
			await createDatabase(MAJOR, 'empty_one', `OWNER ${account.user}`);
			expect(await restore('empty_one', false)).toBe(false);
			expect(await restore('fresh_one', false)).toBe(true);
			expect(await rejection(restore('created_once', true))).toMatchObject({
				code: 'EXISTS',
			});
		}, 60_000);

		test('a database that is not there is NO_DATABASE', async () => {
			const missing = as('not_there');
			for (const call of [
				inspectDatabase(missing),
				shop
					.binding()
					.then(({ backups }) =>
						backups.create(postgresSource({ connection: missing })),
					),
			]) {
				const error = await rejection(call);
				expect(String(error)).not.toContain(account.password);
				expect(error).toMatchObject({ code: 'NO_DATABASE' });
			}
		}, 60_000);

		test('the server’s own errors carry an SQLSTATE and no cause', async () => {
			const error = (await rejection(
				inspectDatabase(as('not_there')),
			)) as Error;
			expect(error).toMatchObject({ code: 'NO_DATABASE', sqlState: '3D000' });
			expect(error.cause).toBeUndefined();
		}, 60_000);

		test('an inspection is stopped by its signal while it counts', async () => {
			const lock = await openSession(connectionOf(MAJOR, 'bound_shop'), 'lock');
			try {
				await lock.query('BEGIN');
				await lock.query('LOCK TABLE public.customer IN ACCESS EXCLUSIVE MODE');
				const signal = AbortSignal.timeout(500);
				const call = inspectDatabase(as('bound_shop'), { rows: true, signal });
				expect(await rejection(call)).toMatchObject({ code: 'ABORTED' });
			} finally {
				await lock.close();
			}
		}, 30_000);

		test('dropDatabase says whether it dropped, and forces only when asked', async () => {
			const maintained = { maintenanceDatabase: 'postgres' };
			await createDatabase(MAJOR, 'doomed', `OWNER ${account.user}`);
			const open = await openSession(as('doomed'), 'open');
			try {
				const busy = dropDatabase(as('bound_shop'), 'doomed', maintained);
				expect(await rejection(busy)).toMatchObject({
					code: 'QUERY',
					sqlState: '55006',
				});
				const forced = { ...maintained, force: true };
				expect(await dropDatabase(as('bound_shop'), 'doomed', forced)).toBe(
					true,
				);
			} finally {
				await open.close().catch(() => undefined);
			}
			expect(await dropDatabase(as('bound_shop'), 'doomed')).toBe(false);
			await createDatabase(MAJOR, 'not_mine');
			const denied = dropDatabase(as('bound_shop'), 'not_mine');
			expect(await rejection(denied)).toMatchObject({ code: 'DENIED' });
		}, 60_000);
	},
);
