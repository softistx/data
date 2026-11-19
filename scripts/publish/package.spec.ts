import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { type Deps, publishPackage } from './package';
import { MIRROR, NPMJS, type Pkg, REGISTRIES } from './targets';

const published = new Set<string>();
const attempts: string[] = [];
const tags: string[] = [];
const tarballsSeen: string[] = [];
const packDirs: string[] = [];
let packs = 0;
let remote: string | null = null;
let failOn: string | null = null;
let throwOn: string | null = null;

const deps = {
	isPublished: async (_n: string, _v: string, r: { label: string }) => {
		if (throwOn === r.label) throw new Error('403 lacks publish access');
		return published.has(r.label);
	},
	pack: async (_p: Pkg, dir: string) => {
		packs++;
		packDirs.push(dir);
		await Bun.write(`${dir}/package.tgz`, 'tarball');
		return { path: `${dir}/package.tgz`, integrity: 'sha512-local' };
	},
	remoteIntegrity: async () => remote,
	publishTo: async (
		_p: Pkg,
		r: { label: string },
		_dir: string,
		tarball: string,
	) => {
		attempts.push(r.label);
		tarballsSeen.push(tarball);
		if (failOn === r.label) return { ok: false, output: 'E500 boom' };
		published.add(r.label);
		return { ok: true, output: '' };
	},
	tag: async (t: string) => {
		tags.push(t);
		return null;
	},
} as unknown as Deps;

const pkg: Pkg = {
	name: '@softistx/redis',
	version: '1.0.0',
	dir: '/nonexistent',
	deps: new Set(),
	registry: NPMJS.url,
};

beforeEach(() => {
	published.clear();
	attempts.length = 0;
	tags.length = 0;
	tarballsSeen.length = 0;
	packDirs.length = 0;
	packs = 0;
	remote = null;
	failOn = null;
	throwOn = null;
});

describe('publishPackage, npmjs target', () => {
	test('publishes to npmjs, then mirrors to npm.softistx.com', async () => {
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toEqual([NPMJS.label, MIRROR.label]);
		expect(tags).toEqual(['@softistx/redis@1.0.0']);
	});

	test('skips each registry that already has the version', async () => {
		published.add(NPMJS.label);
		published.add(MIRROR.label);
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'up-to-date',
		);
		expect(attempts).toEqual([]);
	});

	test('a mirror failure after npmjs succeeded is not a primary failure; the rerun retries only the mirror', async () => {
		failOn = MIRROR.label;
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'mirror-failed',
		);
		expect(tags).toEqual(['@softistx/redis@1.0.0']);
		expect(published.has(NPMJS.label)).toBe(true);
		failOn = null;
		attempts.length = 0;
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toEqual([MIRROR.label]);
	});

	test('a mirror read error (token) is a mirror failure too', async () => {
		throwOn = MIRROR.label;
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'mirror-failed',
		);
	});

	test('an npmjs failure stays a primary failure and nothing is mirrored', async () => {
		failOn = NPMJS.label;
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'failed',
		);
		expect(attempts).toEqual([NPMJS.label]);
		expect(tags).toEqual([]);
	});
});

describe('publishPackage, a primary read error', () => {
	test('a failed isPublished read on the primary is a failure of that package, not a throw', async () => {
		throwOn = NPMJS.label;
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'failed',
		);
		expect(attempts).toEqual([]);
	});
});

describe('publishPackage, all target', () => {
	const privatePkg: Pkg = {
		name: '@softistx/drizzle',
		version: '1.0.0',
		dir: '/nonexistent',
		deps: new Set(),
		registry: 'https://npm.softistx.com',
	};

	test('an npmjs package goes to npmjs then its mirror', async () => {
		expect(await publishPackage(pkg, 'all', '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toEqual([NPMJS.label, MIRROR.label]);
	});

	test('a private package goes to the two private registries and never to npmjs', async () => {
		expect(
			await publishPackage(privatePkg, 'all', '/tmp', undefined, deps),
		).toBe('published');
		expect(attempts).toEqual(REGISTRIES.map((r) => r.label));
		expect(attempts).not.toContain(NPMJS.label);
	});
});

describe('publishPackage, one tarball', () => {
	test('packs once and gives the same tarball to every registry', async () => {
		await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps);
		expect(packs).toBe(1);
		expect(tarballsSeen).toHaveLength(2);
		expect(new Set(tarballsSeen).size).toBe(1);

		tarballsSeen.length = 0;
		published.clear();
		await publishPackage(
			{ ...pkg, registry: 'https://npm.softistx.com' },
			'all',
			'/tmp',
			undefined,
			deps,
		);
		expect(tarballsSeen).toHaveLength(2);
		expect(new Set(tarballsSeen).size).toBe(1);
	});

	test('deletes the temp tarball afterwards, also after a failure', async () => {
		await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps);
		failOn = NPMJS.label;
		published.clear();
		await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps);
		expect(packDirs).toHaveLength(2);
		for (const dir of packDirs) expect(existsSync(dir)).toBe(false);
	});

	test('packs nothing when every registry already has the version', async () => {
		published.add(NPMJS.label);
		published.add(MIRROR.label);
		await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps);
		expect(packs).toBe(0);
	});
});

describe('publishPackage, integrity check', () => {
	const errors: string[] = [];
	let spy: ReturnType<typeof spyOn>;
	beforeEach(() => {
		errors.length = 0;
		spy = spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
			errors.push(a.join(' '));
		});
	});
	afterEach(() => spy.mockRestore());

	test('a registry whose integrity differs gets a warning, and the publish still succeeds', async () => {
		remote = 'sha512-other';
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(errors.filter((e) => e.includes('warning'))).toHaveLength(2);
		expect(errors.join('\n')).toContain('sha512-other');
	});

	test('a version npmjs already had, differing from the pack, warns on the mirror run without failing', async () => {
		published.add(NPMJS.label);
		remote = 'sha512-other';
		expect(await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(errors.some((e) => e.includes('warning'))).toBe(true);
	});

	test('the same integrity, or an unreadable one, says nothing', async () => {
		remote = 'sha512-local';
		await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps);
		published.clear();
		remote = null;
		await publishPackage(pkg, 'npmjs', '/tmp', undefined, deps);
		expect(errors.filter((e) => e.includes('warning'))).toEqual([]);
	});
});
