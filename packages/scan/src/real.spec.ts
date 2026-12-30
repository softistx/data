/**
 * Against a real `clamd`, only when `SCAN_CLAMD=host:port` names one that runs
 * the configuration of `docs/guide/server.md`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import { createScanner } from '.';
import { eicar } from './testing';

const target = process.env['SCAN_CLAMD'];
const [host, port] = target?.split(':') ?? [];
const MiB = 1024 * 1024;

describe.skipIf(!target)('a real clamd', () => {
	const scanner = createScanner({
		host: host ?? 'unset',
		port: Number(port ?? 3310),
	});
	let dir = '';
	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'scan-real-'));
		await Bun.write(join(dir, 'e.com'), eicar());
		await Bun.write(join(dir, 'zeros.bin'), new Uint8Array(115 * MiB));
		await $`zip -q plain.zip e.com`.cwd(dir);
		await $`zip -q -P secret locked.zip e.com`.cwd(dir);
		await $`zip -q after.zip zeros.bin e.com`.cwd(dir);
		await $`zip -q before.zip e.com zeros.bin`.cwd(dir);
		await $`zip -q alone.zip zeros.bin`.cwd(dir);
	});
	afterAll(async () => {
		if (dir) await rm(dir, { recursive: true, force: true });
	});
	const file = (name: string) => Bun.file(join(dir, name));

	test('ping and version', async () => {
		await scanner.ping();
		const version = await scanner.version();
		expect(version.engine).toMatch(/^\d+\./);
		expect(version.signatures).toBeGreaterThan(0);
	});

	test('clean, infected, encrypted', async () => {
		expect(await scanner.scan(new TextEncoder().encode('hello'))).toEqual({
			status: 'clean',
		});
		expect(await scanner.scan(new Uint8Array(0))).toEqual({ status: 'clean' });
		for (const body of [eicar(), file('plain.zip')]) {
			expect((await scanner.scan(body)).status).toBe('infected');
		}
		expect(await scanner.scan(file('locked.zip'))).toEqual({
			status: 'unscannable',
			reason: 'encrypted',
		});
	});

	test('a body past the stream limit is too large', async () => {
		expect(await scanner.scan(new Uint8Array(150 * MiB))).toEqual({
			status: 'unscannable',
			reason: 'too-large',
		});
	});

	// The limit the documentation states: a member past `MaxFileSize` is skipped,
	// and nothing says so.
	test('an oversized archive member is skipped in silence', async () => {
		expect(await scanner.scan(file('alone.zip'))).toEqual({ status: 'clean' });
		for (const name of ['before.zip', 'after.zip']) {
			expect((await scanner.scan(file(name))).status).toBe('infected');
		}
	});
});
