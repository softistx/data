import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
	CA,
	connectionOf,
	createDatabase,
	limited,
	psql,
	role,
	startServer,
} from '../test/cluster';
import { rejection } from '../test/rejection';
import { repository } from '../test/servers.fixtures';
import {
	inspectDatabase,
	inspectServer,
	postgresSource,
	postgresTarget,
} from './index';

let repo: Awaited<ReturnType<typeof repository>>;
let id: string;
const shop = () => connectionOf(16, 'small');

/** Every file under `folder`, the largest first. */
async function files(folder: string): Promise<string[]> {
	const names = await readdir(folder, { recursive: true, withFileTypes: true });
	const paths = names
		.filter((n) => n.isFile())
		.map((n) => join(n.parentPath, n.name));
	return paths.sort((a, b) => Bun.file(b).size - Bun.file(a).size);
}

const tools = async () =>
	(await Bun.$`ps -eo comm`.text())
		.split('\n')
		.filter((line) => /pg_(dump|restore)/.test(line));

describe.skipIf(!process.env['POSTGRES_BACKUP_SERVERS'])('what fails', () => {
	beforeAll(async () => {
		repo = await repository();
		await startServer(16);
		await createDatabase(16, 'small');
		await psql(
			16,
			'small',
			`CREATE TABLE t (id int PRIMARY KEY, body text);
			INSERT INTO t SELECT n, md5(n::text) || md5((n+1)::text) FROM generate_series(1, 300000) n`,
		);
		id = (await repo.create(postgresSource({ connection: shop() }))).id;
	}, 120_000);
	afterAll(async () => repo?.remove());

	test('a refused login is AUTH', async () => {
		const error = await rejection(
			inspectServer({ ...shop(), password: 'nope' }),
		);
		expect(error).toMatchObject({ code: 'AUTH', sqlState: '28P01' });
	});

	test('a certificate the store does not know, or another name, is TLS', async () => {
		for (const connection of [
			{ ...shop(), tls: 'verify-full' as const },
			{ ...shop(), host: '127.0.0.1' },
		]) {
			expect(await rejection(inspectServer(connection))).toMatchObject({
				code: 'TLS',
			});
		}
	});

	test('the system store, moved by SSL_CERT_FILE, serves both clients', async () => {
		process.env['SSL_CERT_FILE'] = CA;
		try {
			const connection = { ...shop(), tls: 'verify-full' as const };
			await repo.create(postgresSource({ connection }));
		} finally {
			delete process.env['SSL_CERT_FILE'];
		}
	}, 60_000);

	test('an account that cannot read everything is DENIED before any entry', async () => {
		const account = await role(16, 'nobody_much');
		const connection = connectionOf(
			16,
			'small',
			account.user,
			account.password,
		);
		expect((await inspectDatabase(connection)).account.canReadEverything).toBe(
			false,
		);
		const error = await rejection(repo.create(postgresSource({ connection })));
		expect(error).toMatchObject({ code: 'DENIED' });
	});

	test('a missing tool is TOOL_MISSING', async () => {
		const source = postgresSource({
			connection: shop(),
			toolsDirectory: () => '/nowhere',
		});
		expect(await rejection(repo.create(source))).toMatchObject({
			code: 'TOOL_MISSING',
		});
	});

	test('a database with something in it is NOT_EMPTY, and keeps it', async () => {
		const target = postgresTarget({ connection: shop() });
		expect(await rejection(repo.restore(id, target))).toMatchObject({
			code: 'NOT_EMPTY',
		});
		expect(await psql(16, 'small', 'SELECT count(*) FROM t')).toBe('300000');
	});

	test('altered bytes fail with the repository error, and verify says INCOMPLETE', async () => {
		// A repository of its own, so the largest object is this backup's data.
		const own = await repository();
		try {
			const made = await own.create(postgresSource({ connection: shop() }));
			const [largest] = await files(own.folder);
			const bytes = new Uint8Array(
				await Bun.file(largest as string).arrayBuffer(),
			);
			const last = bytes.length - 100;
			bytes[last] = (bytes[last] as number) ^ 1;
			await Bun.write(largest as string, bytes);
			const target = postgresTarget({
				connection: connectionOf(16, 'altered'),
			});
			const error = await rejection(own.restore(made.id, target));
			expect(error).not.toMatchObject({ code: 'RESTORE_FAILED' });
			expect(await rejection(target.verify())).toMatchObject({
				code: 'INCOMPLETE',
			});
			expect(await tools()).toEqual([]);
		} finally {
			await own.remove();
		}
	}, 120_000);

	test('an abort during a restore stops the tool', async () => {
		const account = await limited(16);
		const abort = new AbortController();
		const target = postgresTarget({
			connection: connectionOf(16, 'aborted', account.user, account.password),
		});
		const run = rejection(
			repo.restore(
				id,
				{
					write(name, stream, options) {
						if (name === 'data') setTimeout(() => abort.abort(), 50);
						return target.write(name, stream, options);
					},
				},
				abort.signal,
			),
		);
		await run;
		expect(await rejection(target.verify())).toMatchObject({
			code: 'INCOMPLETE',
		});
		expect(await tools()).toEqual([]);
	}, 120_000);

	test('an abort during a backup stops the tool', async () => {
		const abort = new AbortController();
		const source = postgresSource({ connection: shop() });
		const run = repo.create(
			{
				kind: source.kind,
				async *entries(since, options) {
					for await (const entry of source.entries(since, options)) {
						if (entry.name === 'data') setTimeout(() => abort.abort(), 50);
						yield entry;
					}
				},
			},
			abort.signal,
		);
		await rejection(run);
		await Bun.sleep(500);
		expect(await tools()).toEqual([]);
	}, 120_000);
});
