import { describe, expect, test } from 'bun:test';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rejection } from '../../test/rejection';
import { dumpStream } from './dump';
import { databaseArgument, restoreEnv, toolEnv } from './env';
import { toolPath } from './locate';
import { restoreStream } from './restore';

const connection = {
	host: 'db.example',
	user: 'backup',
	password: 's3cret',
	database: 'shop',
};

const bytes = (...chunks: string[]) =>
	new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks)
				controller.enqueue(new TextEncoder().encode(chunk));
			controller.close();
		},
	});

const sh = (script: string) => ({
	command: ['/bin/sh', '-c', script],
	env: {},
});

describe('toolEnv', () => {
	test('verifies the certificate and the host against the system store', () => {
		expect(toolEnv(connection)).toMatchObject({
			PGPASSWORD: 's3cret',
			PGSSLMODE: 'verify-full',
			PGSSLROOTCERT: 'system',
			PGPORT: '5432',
		});
	});

	test('takes a CA file, or no TLS at all', () => {
		expect(
			toolEnv({ ...connection, tls: { ca: '/etc/ca.pem' } })['PGSSLROOTCERT'],
		).toBe('/etc/ca.pem');
		const plain = toolEnv({ ...connection, tls: false });
		expect(plain['PGSSLMODE']).toBe('disable');
		expect(plain['PGSSLROOTCERT']).toBeUndefined();
	});

	test('only a restore is told that it may write', () => {
		expect(toolEnv(connection)['PGOPTIONS']).toBeUndefined();
		expect(restoreEnv(connection)).toEqual({
			...toolEnv(connection),
			PGOPTIONS: '-c default_transaction_read_only=off',
		});
	});

	test('a database name is never read as a connection string', () => {
		expect(databaseArgument("a' host=evil\\")).toBe(
			"dbname='a\\' host=evil\\\\'",
		);
	});
});

describe('toolPath', () => {
	test('a missing tool is TOOL_MISSING, naming where it looked', async () => {
		const error = await rejection(
			toolPath(() => '/nowhere', 17, 'pg_dump', 'x'),
		);
		expect(error).toMatchObject({ code: 'TOOL_MISSING' });
		expect(String(error)).toContain('/nowhere/pg_dump');
	});

	test('an executable there is found', async () => {
		const folder = await mkdtemp(join(tmpdir(), 'pg-tools-'));
		try {
			await Bun.write(join(folder, 'pg_dump'), '#!/bin/sh\n');
			await chmod(join(folder, 'pg_dump'), 0o755);
			expect(await toolPath(() => folder, 17, 'pg_dump', 'x')).toBe(
				join(folder, 'pg_dump'),
			);
		} finally {
			await rm(folder, { recursive: true });
		}
	});
});

describe('dumpStream', () => {
	test('gives what the tool wrote', async () => {
		const stream = dumpStream(sh('printf hello'));
		expect(await new Response(stream).text()).toBe('hello');
	});

	test('fails rather than ends when the tool fails, saying nothing it printed', async () => {
		const stream = dumpStream(
			sh('printf part; echo "row: secret" >&2; exit 3'),
		);
		const error = await rejection(new Response(stream).text());
		expect(error).toMatchObject({ code: 'DUMP_FAILED', exitCode: 3 });
		expect(String(error)).not.toContain('secret');
	});

	test('an abort kills the tool', async () => {
		const abort = new AbortController();
		const stream = dumpStream({ ...sh('exec sleep 30'), signal: abort.signal });
		const read = rejection(new Response(stream).text());
		abort.abort();
		expect(await read).toMatchObject({ code: 'ABORTED' });
	});

	test('a cancelled stream leaves no child behind', async () => {
		const started = performance.now();
		await dumpStream(sh('exec sleep 30')).cancel();
		expect(performance.now() - started).toBeLessThan(5000);
	});
});

describe('restoreStream', () => {
	test('reads the stream to its end even when the tool stops reading', async () => {
		let ended = false;
		const big = 'x'.repeat(1 << 20);
		let left = 8;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (left-- > 0)
					return controller.enqueue(new TextEncoder().encode(big));
				ended = true;
				controller.close();
			},
		});
		await restoreStream(sh('exit 0'), stream);
		expect(ended).toBe(true);
	});

	test('a tool that fails is RESTORE_FAILED with its code alone', async () => {
		const error = await rejection(
			restoreStream(sh('cat >/dev/null; exit 2'), bytes('a')),
		);
		expect(error).toMatchObject({ code: 'RESTORE_FAILED', exitCode: 2 });
	});

	test("the stream's own failure wins over the tool's", async () => {
		const altered = new Error('altered bytes');
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.error(altered);
			},
		});
		expect(
			await rejection(restoreStream(sh('cat >/dev/null; exit 1'), stream)),
		).toBe(altered);
	});

	test('an abort kills the tool and waits for it', async () => {
		const abort = new AbortController();
		const stream = new ReadableStream<Uint8Array>({
			pull: () => new Promise(() => {}),
		});
		const done = rejection(
			restoreStream({ ...sh('exec sleep 30'), signal: abort.signal }, stream),
		);
		abort.abort();
		expect(await done).toMatchObject({ code: 'ABORTED' });
	});
});
