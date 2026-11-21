import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	appendChangesetsOutput,
	changesetsGitTagEvent,
	inDependencyOrder,
	isAlreadyPublishedError,
	isPublished,
	NPMJS,
	type Pkg,
	publishBunfig,
	publishFlags,
	publishVerdict,
} from './publish';

describe('changesets/action@v2 output', () => {
	test('emits one NDJSON git-tag event per line', () => {
		const line = changesetsGitTagEvent('@nxgt/shared', '@nxgt/shared@1.2.3');
		expect(line.endsWith('\n')).toBe(true);
		expect(JSON.parse(line)).toEqual({
			type: 'git-tag',
			tag: '@nxgt/shared@1.2.3',
			packageName: '@nxgt/shared',
		});
	});

	test('appends events so a second publish does not clobber the first', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'changesets-output-'));
		const path = join(dir, 'output.ndjson');
		await appendChangesetsOutput(path, '@nxgt/i18n', '@nxgt/i18n@1.0.3');
		await appendChangesetsOutput(path, '@nxgt/shared', '@nxgt/shared@1.0.4');
		const raw = await readFile(path, 'utf8');
		const events = raw
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line));
		expect(events).toEqual([
			{
				type: 'git-tag',
				tag: '@nxgt/i18n@1.0.3',
				packageName: '@nxgt/i18n',
			},
			{
				type: 'git-tag',
				tag: '@nxgt/shared@1.0.4',
				packageName: '@nxgt/shared',
			},
		]);
	});
});

describe('inDependencyOrder', () => {
	const pkg = (name: string, deps: string[] = []): Pkg => ({
		name,
		version: '1.0.0',
		dir: `/packages/${name}`,
		deps: new Set(deps),
	});

	test('publishes a dependency before the package that needs it', () => {
		const order = inDependencyOrder([
			pkg('@nxgt/app', ['@nxgt/core']),
			pkg('@nxgt/core'),
			pkg('@nxgt/plugin', ['@nxgt/app']),
		]);
		expect(order.map((p) => p.name)).toEqual([
			'@nxgt/core',
			'@nxgt/app',
			'@nxgt/plugin',
		]);
	});

	test('a dependency outside the workspace waits for nothing', () => {
		const order = inDependencyOrder([pkg('@nxgt/one', ['@nxgt/elsewhere'])]);
		expect(order.map((p) => p.name)).toEqual(['@nxgt/one']);
	});

	test('names the packages in a cycle rather than looping', () => {
		expect(() =>
			inDependencyOrder([
				pkg('@nxgt/a', ['@nxgt/b']),
				pkg('@nxgt/b', ['@nxgt/a']),
			]),
		).toThrow('dependency cycle between: @nxgt/a, @nxgt/b');
	});
});

describe('isPublished', () => {
	const answer = (status: number, body: unknown = {}) =>
		(async () =>
			new Response(JSON.stringify(body), {
				status,
			})) as unknown as typeof fetch;
	const registry = NPMJS;

	async function withToken<T>(
		token: string | undefined,
		run: () => Promise<T>,
	): Promise<T> {
		const before = process.env[registry.tokenEnv];
		if (token === undefined) delete process.env[registry.tokenEnv];
		else process.env[registry.tokenEnv] = token;
		try {
			return await run();
		} finally {
			if (before === undefined) delete process.env[registry.tokenEnv];
			else process.env[registry.tokenEnv] = before;
		}
	}

	test('fails fast when the registry token is unset', async () => {
		await expect(
			withToken(undefined, () =>
				isPublished('@softistx/mongo', '1.0.0', registry, answer(200)),
			),
		).rejects.toThrow('NPM_TOKEN is unset');
	});

	test('a 404 means never published', async () => {
		expect(
			await withToken('t', () =>
				isPublished('@softistx/mongo', '1.0.0', registry, answer(404)),
			),
		).toBe(false);
	});

	test('a 401 or 403 throws instead of answering no', async () => {
		for (const status of [401, 403]) {
			await expect(
				withToken('t', () =>
					isPublished('@softistx/mongo', '1.0.0', registry, answer(status)),
				),
			).rejects.toThrow(String(status));
		}
	});

	test('a 200 looks the version up', async () => {
		const doc = { versions: { '1.0.0': {} } };
		const ask = (v: string) =>
			withToken('t', () =>
				isPublished('@softistx/mongo', v, registry, answer(200, doc)),
			);
		expect(await ask('1.0.0')).toBe(true);
		expect(await ask('1.0.1')).toBe(false);
	});
});

describe('the one registry', () => {
	test('is public npmjs, with its token from the environment', () => {
		expect(NPMJS.url).toBe('https://registry.npmjs.org');
		expect(NPMJS.tokenEnv).toBe('NPM_TOKEN');
		const text = publishBunfig(NPMJS);
		expect(text).toContain('url = "https://registry.npmjs.org/"');
		expect(text).toContain('token = "$NPM_TOKEN"');
	});
});

describe('publish', () => {
	test('E409 "previously staged" counts as published', () => {
		expect(
			isAlreadyPublishedError(
				'npm error code E409\nnpm error 409 Conflict - Cannot publish over previously staged version 1.0.0',
			),
		).toBe(true);
		expect(isAlreadyPublishedError('npm error code E403')).toBe(false);
	});

	test('an E409 "previously staged" answer is skipped, not failed', () => {
		const staged =
			'npm error code E409\nnpm error 409 Conflict - Cannot publish over previously staged version 1.0.0';
		expect(publishVerdict(false, staged)).toBe('skipped');
		expect(publishVerdict(false, 'npm error code E403')).toBe('failed');
		expect(publishVerdict(true, '')).toBe('published');
	});
});

describe('publishFlags', () => {
	test('every package publishes public', () => {
		expect(publishFlags(false)).toEqual(['--access', 'restricted']);
	});

	test('a dry run adds --dry-run', () => {
		expect(publishFlags(true)).toEqual(['--dry-run', '--access', 'restricted']);
	});
});
