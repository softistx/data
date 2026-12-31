import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	connectionOf,
	createDatabase,
	limited,
	psql,
	startServer,
} from '../test/cluster';
import { rejection } from '../test/rejection';
import { repository } from '../test/servers.fixtures';
import { postgresSource, postgresTarget } from './index';

let repo: Awaited<ReturnType<typeof repository>>;
let id: string;
let account: { user: string; password: string };
const to = (database: string) =>
	connectionOf(18, database, account.user, account.password);

describe.skipIf(!process.env['POSTGRES_BACKUP_SERVERS'])(
	'PostGIS, which is not trusted',
	() => {
		beforeAll(async () => {
			repo = await repository();
			await startServer(18);
			await startServer(17);
			account = await limited(18);
			await createDatabase(18, 'maps');
			await psql(
				18,
				'maps',
				`CREATE EXTENSION postgis;
			CREATE TABLE place (id int PRIMARY KEY, at geometry(Point, 4326));
			CREATE INDEX ON place USING gist (at);
			INSERT INTO place SELECT n, ST_SetSRID(ST_MakePoint(n % 90, n % 45), 4326) FROM generate_series(1, 100) n;
			INSERT INTO spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text)
				VALUES (990001, 'own', 1, 'x', '+proj=longlat')`,
			);
			await createDatabase(18, 'gis_template');
			await psql(18, 'gis_template', 'CREATE EXTENSION postgis');
			await psql(
				18,
				'gis_template',
				`GRANT INSERT ON spatial_ref_sys TO ${account.user}`,
			);
			await createDatabase(18, 'closed_template');
			await psql(18, 'closed_template', 'CREATE EXTENSION postgis');
			for (const name of ['gis_template', 'closed_template'])
				await psql(18, 'postgres', `ALTER DATABASE ${name} IS_TEMPLATE true`);
			id = (await repo.create(postgresSource({ connection: to('maps') }))).id;
		}, 120_000);
		afterAll(async () => repo?.remove());

		test('is refused by name to an account that cannot create it', async () => {
			const target = postgresTarget({ connection: to('no_template') });
			const error = await rejection(repo.restore(id, target));
			expect(String(error)).toContain('postgis');
			expect(error).toMatchObject({
				code: 'EXTENSION',
				extensions: ['postgis'],
			});
		}, 60_000);

		test('comes from a prepared template', async () => {
			const target = postgresTarget({
				connection: to('from_template'),
				template: 'gis_template',
			});
			await repo.restore(id, target);
			await target.verify();
			expect(
				await psql(
					18,
					'from_template',
					'SELECT count(*), max(ST_X(at)) FROM place',
				),
			).toBe('100|89');
			expect(
				await psql(
					18,
					'from_template',
					'SELECT auth_name FROM spatial_ref_sys WHERE srid = 990001',
				),
			).toBe('own');
		}, 60_000);

		test('a template whose tables are closed to the account is refused', async () => {
			const target = postgresTarget({
				connection: to('from_closed'),
				template: 'closed_template',
			});
			const error = await rejection(repo.restore(id, target));
			expect(String(error)).toContain('spatial_ref_sys');
			expect(error).toMatchObject({ code: 'DENIED' });
			expect(
				await psql(
					18,
					'postgres',
					`SELECT count(*) FROM pg_database WHERE datname = 'from_closed'`,
				),
			).toBe('0');
		}, 60_000);

		test('a server without it names it', async () => {
			const target = postgresTarget({ connection: connectionOf(19, 'never') });
			await startServer(19);
			const error = await rejection(repo.restore(id, target));
			expect(String(error)).toContain('not available on the server');
			expect(error).toMatchObject({
				code: 'EXTENSION',
				extensions: ['postgis'],
			});
		}, 60_000);
	},
);
