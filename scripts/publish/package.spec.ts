import { beforeEach, describe, expect, test } from 'bun:test';
import { type Deps, publishPackage } from './package';
import { MIRROR, NPMJS, type Pkg, REGISTRIES } from './targets';

const published = new Set<string>();
const attempts: string[] = [];
const tags: string[] = [];
let failOn: string | null = null;
let throwOn: string | null = null;

const deps = {
	isPublished: async (_n: string, _v: string, r: { label: string }) => {
		if (throwOn === r.label) throw new Error('403 lacks publish access');
		return published.has(r.label);
	},
	publishTo: async (_p: Pkg, r: { label: string }) => {
		attempts.push(r.label);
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
