import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { type Deps, publishPackage } from './package';
import { NPMJS, type Pkg } from './targets';

let onNpmjs = false;
const attempts: string[] = [];
const tags: string[] = [];
const tarballsSeen: string[] = [];
const packDirs: string[] = [];
let packs = 0;
let remote: string | null = null;
let publishOutput: { ok: boolean; output: string } = { ok: true, output: '' };
let readError = false;
const sleeps: number[] = [];
const answers: { ok: boolean; output: string }[] = [];
let reads = 0;

const deps = {
	isPublished: async () => {
		if (readError) throw new Error('403 lacks publish access');
		reads++;
		return onNpmjs;
	},
	sleep: async (ms: number) => {
		sleeps.push(ms);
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
		return answers.shift() ?? publishOutput;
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
};

const errors: string[] = [];
let spy: ReturnType<typeof spyOn>;

beforeEach(() => {
	onNpmjs = false;
	attempts.length = 0;
	tags.length = 0;
	tarballsSeen.length = 0;
	packDirs.length = 0;
	errors.length = 0;
	packs = 0;
	remote = null;
	publishOutput = { ok: true, output: '' };
	readError = false;
	sleeps.length = 0;
	answers.length = 0;
	reads = 0;
	spy = spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
		errors.push(a.join(' '));
	});
});
afterEach(() => spy.mockRestore());

describe('publishPackage', () => {
	test('publishes to npmjs only, packs once, and tags', async () => {
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toEqual([NPMJS.label]);
		expect(packs).toBe(1);
		expect(tags).toEqual(['@softistx/redis@1.0.0']);
	});

	test('a version already on npmjs is up to date: nothing packed, published or tagged', async () => {
		onNpmjs = true;
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'up-to-date',
		);
		expect(attempts).toEqual([]);
		expect(packs).toBe(0);
		expect(tags).toEqual([]);
	});

	test('a failed publish is a failure and tags nothing', async () => {
		publishOutput = { ok: false, output: 'E500 boom' };
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe('failed');
		expect(tags).toEqual([]);
	});

	test('a failed read of npmjs is a failure of that package, not a throw', async () => {
		readError = true;
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe('failed');
		expect(attempts).toEqual([]);
	});

	test('E409 "previously staged" counts as published: up to date, no tag', async () => {
		publishOutput = {
			ok: false,
			output:
				'npm error code E409\nnpm error 409 Conflict - Cannot publish over previously staged version 1.0.0',
		};
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'up-to-date',
		);
		expect(tags).toEqual([]);
	});
});

describe('publishPackage, transient npmjs failures', () => {
	const packument = { ok: false, output: 'Failed to save packument.' };

	test('a failed publish then a success is published, tagged, packed once', async () => {
		answers.push(packument);
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toHaveLength(2);
		expect(packs).toBe(1);
		expect(sleeps).toEqual([10_000]);
		expect(tags).toEqual(['@softistx/redis@1.0.0']);
	});

	test('a publish that landed despite the error counts as published', async () => {
		answers.push(packument);
		const landed = {
			...deps,
			isPublished: async () => reads++ > 0,
		} as unknown as Deps;
		expect(await publishPackage(pkg, '/tmp', undefined, landed)).toBe(
			'published',
		);
		expect(attempts).toHaveLength(1);
		expect(tags).toEqual(['@softistx/redis@1.0.0']);
	});

	test('still failing after 3 attempts is a failure, nothing tagged', async () => {
		publishOutput = packument;
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe('failed');
		expect(attempts).toHaveLength(3);
		expect(sleeps).toEqual([10_000, 30_000]);
		expect(tags).toEqual([]);
	});

	test('a 403 is not retried', async () => {
		publishOutput = { ok: false, output: 'E403 Forbidden' };
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe('failed');
		expect(attempts).toHaveLength(1);
		expect(sleeps).toEqual([]);
	});
});

describe('publishPackage, one tarball', () => {
	test('publishes the tarball it packed', async () => {
		await publishPackage(pkg, '/tmp', undefined, deps);
		expect(tarballsSeen).toHaveLength(1);
		expect(tarballsSeen[0]).toBe(`${packDirs[0]}/package.tgz`);
	});

	test('deletes the temp tarball afterwards, also after a failure', async () => {
		await publishPackage(pkg, '/tmp', undefined, deps);
		publishOutput = { ok: false, output: 'E500 boom' };
		await publishPackage(pkg, '/tmp', undefined, deps);
		expect(packDirs).toHaveLength(2);
		for (const dir of packDirs) expect(existsSync(dir)).toBe(false);
	});
});

describe('publishPackage, integrity check', () => {
	test('an integrity that differs from npmjs gets a warning, and the publish still succeeds', async () => {
		remote = 'sha512-other';
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(errors.filter((e) => e.includes('warning'))).toHaveLength(1);
		expect(errors.join('\n')).toContain('sha512-other');
	});

	test('an E409 skip is not compared: no warning', async () => {
		publishOutput = {
			ok: false,
			output: 'E409 Conflict - Cannot publish over previously staged version',
		};
		remote = 'sha512-other';
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'up-to-date',
		);
		expect(errors.some((e) => e.includes('warning'))).toBe(false);
	});

	test('PUBLISH_DRY_RUN=1 skips the integrity check', async () => {
		remote = 'sha512-other';
		process.env.PUBLISH_DRY_RUN = '1';
		try {
			await publishPackage(pkg, '/tmp', undefined, deps);
		} finally {
			delete process.env.PUBLISH_DRY_RUN;
		}
		expect(errors.some((e) => e.includes('warning'))).toBe(false);
	});

	test('the same integrity, or an unreadable one, says nothing', async () => {
		remote = 'sha512-local';
		await publishPackage(pkg, '/tmp', undefined, deps);
		remote = null;
		await publishPackage(pkg, '/tmp', undefined, deps);
		expect(errors.filter((e) => e.includes('warning'))).toEqual([]);
	});
});

describe('publishPackage, pack and tag errors', () => {
	test('a pack that throws rejects and leaves no temp dir', async () => {
		const failing = {
			...deps,
			pack: async (_p: Pkg, dir: string) => {
				packDirs.push(dir);
				throw new Error('pack boom');
			},
		} as unknown as Deps;
		await expect(
			publishPackage(pkg, '/tmp', undefined, failing),
		).rejects.toThrow('pack boom');
		expect(packDirs).toHaveLength(1);
		expect(existsSync(packDirs[0] as string)).toBe(false);
		expect(attempts).toEqual([]);
	});

	test('a tag error warns and the result is still published', async () => {
		const tagFails = {
			...deps,
			tag: async () => 'fatal: tag boom',
		} as unknown as Deps;
		expect(await publishPackage(pkg, '/tmp', undefined, tagFails)).toBe(
			'published',
		);
		expect(errors.join('\n')).toContain('could not tag');
		expect(errors.join('\n')).toContain('tag boom');
	});
});
