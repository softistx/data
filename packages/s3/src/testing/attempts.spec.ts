import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rejection } from '../../test/rejection';
import { SEAWEEDFS_CACHE } from '../../test/server';
import type { S3Error } from '../errors/s3-error';
import { startTestS3, type TestS3Options } from '.';
import { seaweedfsBinary } from './seaweedfs';

// `startTimeoutMs` and `attempts`, against a `binary` that is a script: one
// that records each start, then does what the test says.

let dir: string;
let temp: string;
let before: string | undefined;

// The servers' own directories go to a `TMPDIR` of this spec's.
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'attempts-spec-'));
	temp = join(dir, 'tmp');
	await mkdir(temp);
	before = process.env['TMPDIR'];
	process.env['TMPDIR'] = temp;
});

afterEach(async () => {
	if (before === undefined) delete process.env['TMPDIR'];
	else process.env['TMPDIR'] = before;
	await rm(dir, { recursive: true, force: true });
});

/** A fake `weed`: notes its pid and its arguments, then runs `then`. */
async function fakeWeed(then: string): Promise<string> {
	const path = join(dir, 'weed');
	await Bun.write(
		path,
		`#!/bin/sh\necho "$$ $*" >> '${join(dir, 'starts')}'\n${then}\n`,
	);
	await chmod(path, 0o755);
	return path;
}

async function starts(): Promise<{ pid: number; s3Port: string }[]> {
	const file = Bun.file(join(dir, 'starts'));
	if (!(await file.exists())) return [];
	return (await file.text())
		.trim()
		.split('\n')
		.map((line) => ({
			pid: Number(line.split(' ')[0]),
			s3Port: /-s3\.port=(\d+)/.exec(line)?.[1] ?? '',
		}));
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

describe('startTestS3 and a server that does not start', () => {
	test('startTimeoutMs ends one attempt, the default, and stops its server', async () => {
		const binary = await fakeWeed('exec sleep 60');
		const error = await rejection(startTestS3({ binary, startTimeoutMs: 500 }));
		expect((error as S3Error).code).toBe('TIMEOUT');
		expect((error as S3Error).message).toContain(
			'did not take a write in 500ms',
		);
		const started = await starts();
		expect(started).toHaveLength(1);
		expect(started.map(({ pid }) => alive(pid))).toEqual([false]);
		expect(await readdir(temp)).toEqual([]);
	}, 20_000);

	test('attempts starts a new server on new ports each time, then throws the last failure', async () => {
		const binary = await fakeWeed('exec sleep 60');
		const error = await rejection(
			startTestS3({ binary, startTimeoutMs: 500, attempts: 3 }),
		);
		expect((error as S3Error).code).toBe('TIMEOUT');
		const started = await starts();
		expect(started).toHaveLength(3);
		expect(new Set(started.map(({ s3Port }) => s3Port)).size).toBe(3);
		expect(started.some(({ pid }) => alive(pid))).toBe(false);
		expect(await readdir(temp)).toEqual([]);
	}, 20_000);

	test('a later attempt that starts is the server', async () => {
		const real = await seaweedfsBinary({ cacheDir: SEAWEEDFS_CACHE });
		const first = join(dir, 'first');
		const binary = await fakeWeed(
			`if [ ! -e '${first}' ]; then touch '${first}'; exit 1; fi\nexec '${real}' "$@"`,
		);
		const s3 = await startTestS3({ binary, attempts: 2 });
		try {
			await s3.createBucket('notes');
			expect(await starts()).toHaveLength(2);
		} finally {
			await s3.stop();
		}
	}, 120_000);

	test('a value that is not a whole number of at least 1 is WRONG_OPTION, and nothing starts', async () => {
		const binary = await fakeWeed('exec sleep 60');
		const wrong: TestS3Options[] = [
			{ attempts: 0 },
			{ attempts: 1.5 },
			{ startTimeoutMs: 0 },
			{ startTimeoutMs: Number.NaN },
		];
		for (const options of wrong) {
			const error = await rejection(startTestS3({ binary, ...options }));
			expect((error as S3Error).code).toBe('WRONG_OPTION');
			expect((error as S3Error).message).toContain(Object.keys(options).join());
		}
		expect(await starts()).toEqual([]);
	});
});
