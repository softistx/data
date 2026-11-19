import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	appendChangesetsOutput,
	changesetsGitTagEvent,
	inDependencyOrder,
	isAlreadyPublishedError,
	isNpmjsPackage,
	isPublished,
	MIRROR,
	NPMJS,
	type Pkg,
	parseTarget,
	publishBunfig,
	publishFlags,
	publishVerdict,
	REGISTRIES,
	type Registry,
	registriesFor,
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
	const registry = REGISTRIES[0] as Registry;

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
		).rejects.toThrow('NPM_REGISTRY_PUBLISH_TOKEN is unset');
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

describe('dual publish', () => {
	test('npm.softistx.com is the primary, GitHub Packages the second', () => {
		expect(REGISTRIES.map((r) => r.url)).toEqual([
			'https://npm.softistx.com',
			'https://npm.pkg.github.com',
		]);
	});

	test('the throwaway bunfig reads the token from the environment', () => {
		const text = publishBunfig(REGISTRIES[0] as Registry);
		expect(text).toContain('url = "https://npm.softistx.com/"');
		expect(text).toContain('token = "$NPM_REGISTRY_PUBLISH_TOKEN"');
	});
});

describe('publish targets', () => {
	const npmjs = { registry: 'https://registry.npmjs.org' };
	const priv = { registry: 'https://npm.softistx.com' };

	test('a package whose publishConfig names npmjs goes to npmjs, then to its npm.softistx.com mirror, from publish.yml', () => {
		expect(isNpmjsPackage(npmjs)).toBe(true);
		expect(registriesFor(npmjs, 'npmjs')).toEqual([NPMJS, MIRROR]);
		expect(registriesFor(npmjs, 'softistx')).toEqual([]);
		expect(MIRROR.url).toBe('https://npm.softistx.com');
		expect(MIRROR.tokenEnv).toBe('NPM_REGISTRY_PUBLISH_TOKEN');
		expect(publishFlags(MIRROR, false)).toEqual([]);
	});

	test('every other package keeps the two registries, and publish.yml leaves it alone', () => {
		expect(registriesFor(priv, 'softistx')).toEqual(REGISTRIES);
		expect(registriesFor({}, 'softistx')).toEqual(REGISTRIES);
		expect(registriesFor(priv, 'npmjs')).toEqual([]);
		expect(registriesFor(priv, 'all')).toEqual(REGISTRIES);
		expect(registriesFor(npmjs, 'all')).toEqual([NPMJS, MIRROR]);
	});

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

describe('parseTarget', () => {
	test('no flag is softistx', () => {
		expect(parseTarget([])).toBe('all');
		expect(parseTarget(['--other'])).toBe('all');
	});

	test('accepts --target=npmjs and --target=softistx', () => {
		expect(parseTarget(['--target=npmjs'])).toBe('npmjs');
		expect(parseTarget(['--target=softistx'])).toBe('softistx');
	});

	test('any other value throws', () => {
		expect(() => parseTarget(['--target=npm'])).toThrow('unknown --target');
	});

	test('--target without a value throws', () => {
		expect(() => parseTarget(['--target'])).toThrow('unknown --target');
		expect(() => parseTarget(['--target='])).toThrow('unknown --target');
	});
});

describe('publishFlags', () => {
	test('a private registry takes no access flag', () => {
		for (const registry of REGISTRIES) {
			expect(publishFlags(registry, false)).toEqual([]);
		}
	});

	test('npmjs publishes public', () => {
		expect(publishFlags(NPMJS, false)).toEqual(['--access', 'public']);
	});

	test('a dry run adds --dry-run', () => {
		expect(publishFlags(NPMJS, true)).toEqual([
			'--dry-run',
			'--access',
			'public',
		]);
		expect(publishFlags(REGISTRIES[0] as Registry, true)).toEqual([
			'--dry-run',
		]);
	});
});
