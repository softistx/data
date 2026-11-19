import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realRegistry from './registry';
import { MIRROR, NPMJS, type Pkg } from './targets';

const published = new Set<string>();
const attempts: string[] = [];
let failOn: string | null = null;
let throwOn: string | null = null;

mock.module('./registry', () => ({
	...realRegistry,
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
}));

const { publishPackage } = await import('./package');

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
	failOn = null;
	throwOn = null;
});
afterAll(() => mock.restore());

describe('publishPackage, npmjs target', () => {
	test('publishes to npmjs, then mirrors to npm.softistx.com', async () => {
		expect(await publishPackage(pkg, 'npmjs', '/tmp')).toBe('published');
		expect(attempts).toEqual([NPMJS.label, MIRROR.label]);
	});

	test('skips each registry that already has the version', async () => {
		published.add(NPMJS.label);
		published.add(MIRROR.label);
		expect(await publishPackage(pkg, 'npmjs', '/tmp')).toBe('up-to-date');
		expect(attempts).toEqual([]);
	});

	test('a mirror failure after npmjs succeeded is not a primary failure; the rerun retries only the mirror', async () => {
		failOn = MIRROR.label;
		expect(await publishPackage(pkg, 'npmjs', '/tmp')).toBe('mirror-failed');
		expect(published.has(NPMJS.label)).toBe(true);
		failOn = null;
		attempts.length = 0;
		expect(await publishPackage(pkg, 'npmjs', '/tmp')).toBe('published');
		expect(attempts).toEqual([MIRROR.label]);
	});

	test('a mirror read error (token) is a mirror failure too', async () => {
		throwOn = MIRROR.label;
		expect(await publishPackage(pkg, 'npmjs', '/tmp')).toBe('mirror-failed');
	});

	test('an npmjs failure stays a primary failure and nothing is mirrored', async () => {
		failOn = NPMJS.label;
		expect(await publishPackage(pkg, 'npmjs', '/tmp')).toBe('failed');
		expect(attempts).toEqual([NPMJS.label]);
	});
});
