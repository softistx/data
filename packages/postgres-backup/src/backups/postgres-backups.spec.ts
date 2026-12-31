import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localRepository } from '@softistx/backup';
import { rejection } from '../../test/rejection';
import {
	databaseExists,
	dropDatabase,
	inspectServer,
	type PostgresBackupsOptions,
	postgresBackups,
} from '../index';

let folder: string;
beforeAll(async () => {
	folder = await mkdtemp(join(tmpdir(), 'pgbackup-wiring-'));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

const connection = {
	host: '127.0.0.1',
	port: 1,
	user: 'u',
	password: 'secret-password',
	database: 'shop',
	tls: false as const,
};
const options = (more: Partial<PostgresBackupsOptions> = {}) => ({
	connection,
	repository: folder,
	keyFile: join(folder, 'backup.key'),
	...more,
});

const refusal = (more: Partial<PostgresBackupsOptions>): unknown => {
	try {
		postgresBackups(options(more));
	} catch (error) {
		return error;
	}
	return undefined;
};

describe('what postgresBackups refuses when configured', () => {
	const local = () => localRepository({ path: '/tmp/x' });

	test.each<[string, Partial<PostgresBackupsOptions>]>([
		['a relative key file', { keyFile: 'backup.key' }],
		['a relative repository', { repository: 'backups' }],
		['no repositories', { repository: [] as never }],
		['two of one name', { repository: [local(), local()] }],
		['a relative tmpDir', { tmpDir: 'tmp' }],
		['a keep naming no rule', { keep: {} }],
		['a keep of zero', { keep: { last: 0 } }],
		['a name no backup can have', { name: 'no/slash' }],
		['no connection', { connection: undefined as never }],
		[
			'a database whose name cannot name a backup',
			{ connection: { ...connection, database: 'sales data/é' } },
		],
	])('%s', (_, more) => {
		expect(refusal(more)).toBeInstanceOf(TypeError);
	});

	test('keep false, or a rule, is taken', () => {
		expect(refusal({ keep: false })).toBeUndefined();
		expect(refusal({ keep: { last: 1 }, name: 'shop' })).toBeUndefined();
	});

	test('a key file that is not there is KEY_FILE, at the first call', async () => {
		const backups = postgresBackups(options());
		for (const call of [backups.run(), backups.drill(), backups.list()]) {
			expect(await rejection(call)).toMatchObject({ code: 'KEY_FILE' });
		}
	});

	test('restore checks the name it is to create', async () => {
		const backups = postgresBackups(options());
		for (const into of ['', 'a'.repeat(64), 'a\0b', undefined as never]) {
			const error = await rejection(backups.restore({ into }));
			expect(error).toBeInstanceOf(TypeError);
		}
	});
});

describe('the database helpers refuse before they connect', () => {
	test.each(['shop', 'postgres', 'template0', 'template1', 'kept', ''])(
		'dropDatabase of "%s"',
		async (database) => {
			const error = await rejection(
				dropDatabase(connection, database, {
					maintenanceDatabase: 'kept',
				}),
			);
			expect(error).toBeInstanceOf(TypeError);
		},
	);

	test('a name the server would cut', async () => {
		const long = 'é'.repeat(32);
		for (const call of [
			databaseExists(connection, long),
			dropDatabase(connection, long),
		]) {
			expect(await rejection(call)).toBeInstanceOf(TypeError);
		}
	});

	test('a signal already aborted is ABORTED', async () => {
		const signal = AbortSignal.abort();
		for (const call of [
			databaseExists(connection, 'other', { signal }),
			dropDatabase(connection, 'other', { signal }),
			inspectServer(connection, { signal }),
		]) {
			expect(await rejection(call)).toMatchObject({ code: 'ABORTED' });
		}
	});

	test('a server that cannot be reached keeps its cause, not the password', async () => {
		const error = (await rejection(inspectServer(connection))) as Error;
		expect(error).toMatchObject({ code: 'CONNECTION' });
		expect(error.cause).toBeInstanceOf(Error);
		expect(Bun.inspect(error)).not.toContain('secret-password');
	});
});
