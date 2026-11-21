import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import {
	behind,
	folderOf,
	latestOf,
	type Manifest,
	manifestOf,
	read,
	report,
	tracked,
} from './check-nxgt-versions';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

const manifests: Manifest[] = [
	{
		dir: 'packages/mongo-kit',
		name: '@softistx/mongo-kit',
		devDependencies: {
			'@softistx/mongo': 'workspace:^',
			'@softistx/openapi-codegen': '^0.18.1',
			mongodb: '^7.6.0',
		},
	},
	{
		dir: 'examples/hono-api',
		name: 'hono-api-example',
		devDependencies: {
			'@softistx/mongo-kit': 'workspace:^',
			'@softistx/openapi-codegen': '^0.18.1',
			'@softistx/openapi-hono': '0.3.1',
		},
	},
	{ dir: 'packages/mongo', name: '@softistx/mongo', devDependencies: {} },
];

const lock = {
	'@softistx/mongo': ['@softistx/mongo@workspace:packages/mongo'],
	'@softistx/openapi-codegen': [
		'@softistx/openapi-codegen@0.18.1',
		'',
		{},
		'sha512-a',
	],
	'@softistx/openapi-hono': [
		'@softistx/openapi-hono@0.3.1',
		'',
		{},
		'sha512-b',
	],
	mongodb: ['mongodb@7.6.0', '', {}, 'sha512-c'],
};

describe('tracked', () => {
	test('lists the @softistx/* devDependencies from outside, with who names them and what is locked', () => {
		expect(tracked(manifests, lock)).toEqual([
			{
				name: '@softistx/openapi-codegen',
				dirs: ['examples/hono-api', 'packages/mongo-kit'],
				locked: ['0.18.1'],
			},
			{
				name: '@softistx/openapi-hono',
				dirs: ['examples/hono-api'],
				locked: ['0.3.1'],
			},
		]);
	});

	test('still tracks the legacy @nxgt/* scope', () => {
		const [legacy] = tracked(
			[
				{
					dir: 'packages/x',
					name: 'x',
					devDependencies: { '@nxgt/old': '1.0.0' },
				},
			],
			{},
		);
		expect(legacy?.name).toBe('@nxgt/old');
	});

	test('skips a sibling, even when the lock names it', () => {
		const names = tracked(manifests, lock).map((one) => one.name);
		expect(names).not.toContain('@softistx/mongo');
		expect(names).not.toContain('@softistx/mongo-kit');
	});

	test('holds every version the lock resolves, oldest first', () => {
		const [codegen] = tracked(manifests, {
			'@softistx/openapi-codegen': ['@softistx/openapi-codegen@0.18.1'],
			'hono-api-example/@softistx/openapi-codegen': [
				'@softistx/openapi-codegen@0.17.1',
			],
		});
		expect(codegen?.locked).toEqual(['0.17.1', '0.18.1']);
	});

	test('reads an empty lock as nothing locked', () => {
		expect(tracked(manifests, {}).map((one) => one.locked)).toEqual([[], []]);
	});
});

describe('tracked, on what is not a release', () => {
	test('skips a workspace: devDependency whose package the list does not hold', () => {
		const [mongo] = manifests;
		expect(tracked(mongo === undefined ? [] : [mongo], lock)).toEqual([
			{
				name: '@softistx/openapi-codegen',
				dirs: ['packages/mongo-kit'],
				locked: ['0.18.1'],
			},
		]);
	});

	test('skips a lock entry that is not a registry version', () => {
		const [codegen] = tracked(manifests, {
			'@softistx/openapi-codegen': ['@softistx/openapi-codegen@0.18.1'],
			'hono-api-example/@softistx/openapi-codegen': [
				'@softistx/openapi-codegen@github:softistx/nxgt-http',
			],
		});
		expect(codegen?.locked).toEqual(['0.18.1']);
	});
});

describe('behind', () => {
	const packages = tracked(manifests, lock);

	test('answers nothing when every lock is at latest', () => {
		expect(
			behind(
				packages,
				new Map([
					['@softistx/openapi-codegen', '0.18.1'],
					['@softistx/openapi-hono', '0.3.1'],
				]),
			),
		).toEqual([]);
	});

	test('answers a package whose lock is below latest, by semver and not by text', () => {
		expect(
			behind(
				packages,
				new Map([
					['@softistx/openapi-codegen', '0.18.1'],
					['@softistx/openapi-hono', '0.10.0'],
				]),
			),
		).toEqual([
			{
				name: '@softistx/openapi-hono',
				dirs: ['examples/hono-api'],
				locked: '0.3.1',
				latest: '0.10.0',
			},
		]);
	});

	test('does not report a lock ahead of latest, as after a dist-tag moved back', () => {
		expect(
			behind(
				packages,
				new Map([
					['@softistx/openapi-codegen', '0.18.0'],
					['@softistx/openapi-hono', '0.3.1'],
				]),
			),
		).toEqual([]);
	});

	test('answers a package the lock does not hold', () => {
		expect(
			behind(
				tracked(manifests, {}),
				new Map([
					['@softistx/openapi-codegen', '0.18.1'],
					['@softistx/openapi-hono', '0.3.1'],
				]),
			).map((one) => one.locked),
		).toEqual([null, null]);
	});

	test('throws when latest is unknown, rather than calling it current', () => {
		expect(() =>
			behind(packages, new Map([['@softistx/openapi-codegen', '0.18.1']])),
		).toThrow('no latest version for @softistx/openapi-hono');
	});
});

describe('report', () => {
	test('names the package, both versions and where it is declared', () => {
		expect(
			report([
				{
					name: '@softistx/openapi-codegen',
					dirs: ['examples/hono-api', 'packages/mongo-kit'],
					locked: '0.17.1',
					latest: '0.18.1',
				},
				{
					name: '@softistx/openapi-hono',
					dirs: ['examples/hono-api'],
					locked: null,
					latest: '0.3.1',
				},
			]),
		).toEqual([
			'@softistx/openapi-codegen: 0.17.1 → 0.18.1 (examples/hono-api, packages/mongo-kit)',
			'@softistx/openapi-hono: not in bun.lock → 0.3.1 (examples/hono-api)',
		]);
	});
});

describe('latestOf', () => {
	const answer = (body: unknown, status = 200) =>
		spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(JSON.stringify(body), { status }),
		);

	afterEach(() => {
		(
			globalThis.fetch as unknown as { mockRestore?: () => void }
		).mockRestore?.();
	});

	test("reads the latest dist-tag's version, at the scoped name escaped", async () => {
		const spy = answer({ version: '0.18.1' });
		expect(await latestOf('@softistx/openapi-codegen')).toBe('0.18.1');
		expect(spy).toHaveBeenCalledWith(
			'https://registry.npmjs.org/@softistx%2fopenapi-codegen/latest',
		);
	});

	test('throws when the registry does not answer 2xx, rather than calling it current', async () => {
		answer({ error: 'Not found' }, 404);
		await expect(latestOf('@nxgt/x')).rejects.toThrow(
			'the registry answered 404 for @nxgt/x',
		);
	});

	test('throws on an answer with no version', async () => {
		answer({});
		await expect(latestOf('@nxgt/x')).rejects.toThrow(
			"no version in @nxgt/x's latest",
		);
	});
});

describe('folderOf', () => {
	test('reads the folder of a <folder>/* workspace', () => {
		expect(folderOf('examples/*')).toBe('examples');
	});

	test('throws on any other glob, rather than skipping what it names', () => {
		for (const glob of ['packages/**', 'examples/hono-api', '*']) {
			expect(() => folderOf(glob)).toThrow(
				`cannot read the workspace ${glob}, only <folder>/*`,
			);
		}
	});
});

describe('manifestOf', () => {
	const json = {
		name: 'hono-api-example',
		dependencies: { '@softistx/openapi-hono': '^0.3.0' },
		devDependencies: { '@softistx/openapi-codegen': '^0.4.1' },
	};

	test("counts a private workspace's dependencies as devDependencies", () => {
		expect(manifestOf('examples/hono-api', { ...json, private: true })).toEqual(
			{
				dir: 'examples/hono-api',
				name: 'hono-api-example',
				devDependencies: {
					'@softistx/openapi-hono': '^0.3.0',
					'@softistx/openapi-codegen': '^0.4.1',
				},
			},
		);
	});

	test("leaves a published package's dependencies out", () => {
		expect(manifestOf('packages/x', json).devDependencies).toEqual({
			'@softistx/openapi-codegen': '^0.4.1',
		});
	});
});

describe('read', () => {
	test("reads this repository's manifests and bun.lock, trailing commas included", async () => {
		const { manifests: found, lockPackages } = await read(ROOT);
		const packages = tracked(found, lockPackages);
		for (const name of [
			'@softistx/openapi-codegen',
			'@softistx/openapi-hono',
		]) {
			expect(packages.find((one) => one.name === name)?.dirs).toEqual([
				'examples/hono-api',
			]);
		}
		for (const one of packages) expect(one.locked.length).toBeGreaterThan(0);
	});
});
