import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	connectionOf,
	createDatabase,
	grantLargeObjects,
	limited,
	plainDump,
	psql,
	startServer,
} from '../test/cluster';
import { rejection } from '../test/rejection';
import { repository, SCHEMA } from '../test/servers.fixtures';
import {
	inspectDatabase,
	postgresSource,
	postgresTarget,
	SUPPORTED_MAJORS,
} from './index';

let repo: Awaited<ReturnType<typeof repository>>;
const ids = new Map<number, string>();

/** `shop` with every kind of object, and the limited account over it. */
async function shop(major: number) {
	await startServer(major);
	const account = await limited(major);
	await createDatabase(major, 'shop');
	await psql(major, 'shop', SCHEMA);
	await grantLargeObjects(major, 'shop', account.user);
	return account;
}

describe.skipIf(!process.env['POSTGRES_BACKUP_SERVERS'])('a restore', () => {
	beforeAll(async () => {
		repo = await repository();
	});
	afterAll(async () => repo?.remove());

	test.each([...SUPPORTED_MAJORS])(
		'of %i, by the limited account, comes back equal',
		async (major) => {
			const { user, password } = await shop(major);
			const from = connectionOf(major, 'shop', user, password);
			const inspection = await inspectDatabase(from);
			expect(inspection.account.canReadEverything).toBe(true);
			const made = await repo.create(postgresSource({ connection: from }));
			ids.set(major, made.id);
			const target = postgresTarget({
				connection: connectionOf(major, 'restored "é"', user, password),
			});
			await repo.restore(made.id, target);
			const check = await target.verify();
			expect(check.largeObjects).toBe(3);
			expect(await plainDump(major, 'restored "é"')).toBe(
				await plainDump(major, 'shop'),
			);
		},
		120_000,
	);

	test('into a newer major passes, into an older one is refused', async () => {
		const newer = postgresTarget({ connection: connectionOf(19, 'from15') });
		await repo.restore(ids.get(15) as string, newer);
		await newer.verify();
		const older = postgresTarget({ connection: connectionOf(15, 'from19') });
		const error = await rejection(repo.restore(ids.get(19) as string, older));
		expect(error).toMatchObject({ code: 'UNSUPPORTED_VERSION' });
		expect(
			await psql(
				15,
				'postgres',
				"SELECT count(*) FROM pg_database WHERE datname = 'from19'",
			),
		).toBe('0');
	}, 120_000);

	test('writes made during the backup are in none of the entries', async () => {
		const source = postgresSource({ connection: connectionOf(17, 'shop') });
		const made = await repo.create({
			kind: source.kind,
			async *entries(since, options) {
				for await (const entry of source.entries(since, options)) {
					if (entry.name === 'pre-data') {
						await psql(
							17,
							'shop',
							`INSERT INTO customer (name, mood) VALUES ('late', 'sad');
							CREATE TABLE late (x int); SELECT lo_from_bytea(0, 'late')`,
						);
					}
					yield entry;
				}
			},
		});
		const target = postgresTarget({ connection: connectionOf(17, 'during') });
		await repo.restore(made.id, target);
		expect((await target.verify()).largeObjects).toBe(3);
		expect(
			await psql(
				17,
				'during',
				"SELECT count(*), to_regclass('late') IS NULL FROM customer",
			),
		).toBe('500|t');
	}, 120_000);
});
