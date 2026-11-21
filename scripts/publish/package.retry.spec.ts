import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { type Deps, publishPackage } from './package';
import { NPMJS, type Pkg } from './targets';

const pkg: Pkg = {
	name: '@softistx/redis',
	version: '1.0.0',
	dir: '/nonexistent',
	deps: new Set(),
};
const packument = { ok: false, output: 'Failed to save packument.' };
const staged = {
	ok: false,
	output: 'E409 Conflict - Cannot publish over previously staged version 1.0.0',
};

const attempts: string[] = [];
const tags: string[] = [];
const sleeps: number[] = [];
let answers: { ok: boolean; output: string }[] = [];
let registry: boolean[] = [];
let packs = 0;

const deps = {
	isPublished: async () => registry.shift() ?? false,
	pack: async (_p: Pkg, dir: string) => {
		packs++;
		await Bun.write(`${dir}/package.tgz`, 'tarball');
		return { path: `${dir}/package.tgz`, integrity: 'sha512-local' };
	},
	remoteIntegrity: async () => null,
	publishTo: async () => {
		attempts.push(NPMJS.label);
		return answers.shift() ?? { ok: true, output: '' };
	},
	sleep: async (ms: number) => {
		sleeps.push(ms);
	},
	tag: async (t: string) => {
		tags.push(t);
		return null;
	},
} as unknown as Deps;

let spies: ReturnType<typeof spyOn>[] = [];
beforeEach(() => {
	attempts.length = 0;
	tags.length = 0;
	sleeps.length = 0;
	answers = [];
	registry = [];
	packs = 0;
	spies = [
		spyOn(console, 'error').mockImplementation(() => {}),
		spyOn(console, 'log').mockImplementation(() => {}),
	];
});
afterEach(() => {
	for (const s of spies) s.mockRestore();
});

describe('publishPackage, transient npmjs failures', () => {
	test('a failed publish then a success is published, tagged, packed once', async () => {
		answers = [packument];
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toHaveLength(2);
		expect(packs).toBe(1);
		expect(sleeps).toEqual([10_000]);
		expect(tags).toEqual(['@softistx/redis@1.0.0']);
	});

	test('a publish that landed despite the error counts as published', async () => {
		answers = [packument];
		registry = [false, true];
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toHaveLength(1);
		expect(tags).toEqual(['@softistx/redis@1.0.0']);
	});

	test('a version that landed on the last attempt is published', async () => {
		answers = [packument, packument, packument];
		registry = [false, false, false, true];
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'published',
		);
		expect(attempts).toHaveLength(3);
		expect(sleeps).toEqual([10_000, 30_000]);
	});

	test('still failing after 3 attempts is a failure, nothing tagged', async () => {
		answers = [packument, packument, packument];
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe('failed');
		expect(attempts).toHaveLength(3);
		expect(sleeps).toEqual([10_000, 30_000]);
		expect(tags).toEqual([]);
	});

	test('a 403 is not retried', async () => {
		answers = [{ ok: false, output: 'E403 Forbidden' }];
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe('failed');
		expect(attempts).toHaveLength(1);
		expect(sleeps).toEqual([]);
	});

	test('a 409 "staged" answer stays a skip: no retry, no sleep', async () => {
		answers = [staged];
		expect(await publishPackage(pkg, '/tmp', undefined, deps)).toBe(
			'up-to-date',
		);
		expect(attempts).toHaveLength(1);
		expect(sleeps).toEqual([]);
		expect(tags).toEqual([]);
	});
});
