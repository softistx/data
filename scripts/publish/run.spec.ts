import { describe, expect, test } from 'bun:test';
import type { Outcome } from './package';
import { publishAll } from './run';
import type { Pkg } from './targets';

const pkg = (name: string, ...deps: string[]): Pkg => ({
	name,
	version: '1.0.0',
	dir: '/nonexistent',
	deps: new Set(deps),
});

describe('publishAll', () => {
	test('an error on one package counts it as failed and the next one still runs', async () => {
		const ran: string[] = [];
		const counts = await publishAll(
			[pkg('a'), pkg('b')],
			'all',
			'/tmp',
			async (p) => {
				ran.push(p.name);
				if (p.name === 'a') throw new Error('boom');
				return 'published';
			},
		);
		expect(ran).toEqual(['a', 'b']);
		expect(counts).toEqual({
			published: 1,
			failed: 1,
			mirrorFailed: 0,
			upToDate: 0,
		});
	});

	test('a package whose dependency failed in this run is skipped and counted as failed, transitively', async () => {
		const ran: string[] = [];
		const outcomes: Record<string, Outcome> = {
			a: 'failed',
			d: 'up-to-date',
		};
		const counts = await publishAll(
			[pkg('a'), pkg('b', 'a'), pkg('c', 'b'), pkg('d')],
			'all',
			'/tmp',
			async (p) => {
				ran.push(p.name);
				return outcomes[p.name] ?? 'published';
			},
		);
		expect(ran).toEqual(['a', 'd']);
		expect(counts).toEqual({
			published: 0,
			failed: 3,
			mirrorFailed: 0,
			upToDate: 1,
		});
	});

	test('a mirror failure does not block its consumers', async () => {
		const counts = await publishAll(
			[pkg('a'), pkg('b', 'a')],
			'all',
			'/tmp',
			async (p) => (p.name === 'a' ? 'mirror-failed' : 'published'),
		);
		expect(counts).toEqual({
			published: 1,
			failed: 0,
			mirrorFailed: 1,
			upToDate: 0,
		});
	});
});
