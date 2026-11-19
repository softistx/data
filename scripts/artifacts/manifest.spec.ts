import { describe, expect, test } from 'bun:test';
import { accessProblems, manifestShapeProblems } from './manifest';

describe('manifestShapeProblems', () => {
	const adapter = (
		peerDependencies: Record<string, string>,
		name = '@softistx/mongo-meilisearch',
	) => ({
		name,
		peerDependencies,
	});

	test('accepts a caret range on a sibling', () => {
		expect(
			manifestShapeProblems([
				{ name: '@softistx/mongo' },
				adapter({ '@softistx/mongo': '^0.2.0' }),
			]),
		).toEqual([]);
	});

	test('refuses an exact pin on a sibling: two copies, two ValidationError classes', () => {
		const problems = manifestShapeProblems([
			{ name: '@softistx/mongo' },
			adapter({ '@softistx/mongo': '0.2.0' }),
		]);
		expect(problems).toEqual([
			expect.stringContaining('pins a sibling exactly'),
		]);
	});

	test('refuses a package that lists itself', () => {
		const problems = manifestShapeProblems([
			{ name: '@softistx/mongo', dependencies: { '@softistx/mongo': '.' } },
		]);
		expect(problems).toEqual([expect.stringContaining('lists itself')]);
	});

	/** `bun pm pack` resolves every `workspace:`; one left means it did not. */
	test('refuses a workspace: left in a field a consumer installs, and not in devDependencies', () => {
		expect(
			manifestShapeProblems([
				{ name: '@softistx/mongo' },
				{
					name: '@softistx/mongo-meilisearch',
					peerDependencies: { '@softistx/mongo': 'workspace:^' },
					devDependencies: { '@softistx/mongo': 'workspace:^' },
				},
			]),
		).toEqual([
			'@softistx/mongo-meilisearch: peerDependencies.@softistx/mongo = workspace:^, ' +
				'which `bun pm pack` should have resolved',
		]);
	});

	test('refuses link: and file: where a consumer installs, and not in devDependencies', () => {
		expect(
			manifestShapeProblems([
				{
					name: '@softistx/mongo',
					dependencies: { a: 'link:../a' },
					optionalDependencies: { b: 'file:../b' },
					devDependencies: { c: 'link:../c' },
				},
			]),
		).toEqual([
			'@softistx/mongo: dependencies.a = link:../a',
			'@softistx/mongo: optionalDependencies.b = file:../b',
		]);
	});
});

describe('accessProblems', () => {
	test('accepts a package restricted on npm.softistx.com', () => {
		expect(
			accessProblems({
				name: '@softistx/drizzle',
				publishConfig: {
					registry: 'https://npm.softistx.com',
					access: 'restricted',
				},
			}),
		).toEqual([]);
	});

	test('accepts a listed public package public on npmjs, and only it', () => {
		const npmjs = {
			registry: 'https://registry.npmjs.org',
			access: 'public',
		};
		expect(
			accessProblems({ name: '@softistx/redis', publishConfig: npmjs }),
		).toEqual([]);
		for (const name of [
			'@softistx/mongo',
			'@softistx/meilisearch',
			'@softistx/mongo-meilisearch',
		]) {
			expect(accessProblems({ name, publishConfig: npmjs })).toEqual([]);
		}
		expect(
			accessProblems({
				name: '@softistx/redis',
				publishConfig: {
					registry: 'https://npm.softistx.com',
					access: 'restricted',
				},
			}),
		).toHaveLength(1);
	});

	test('refuses, by name, a package outside PUBLIC_PACKAGES that would be published public on npmjs', () => {
		const problems = accessProblems({
			name: '@softistx/drizzle',
			publishConfig: {
				registry: 'https://registry.npmjs.org',
				access: 'public',
			},
		});
		expect(problems).toHaveLength(1);
		expect(problems[0]).toStartWith('@softistx/drizzle:');
	});

	test('refuses a public package that depends on or peers a private @softistx package', () => {
		const npmjs = {
			registry: 'https://registry.npmjs.org',
			access: 'public',
		};
		const problems = accessProblems({
			name: '@softistx/mongo-meilisearch',
			publishConfig: npmjs,
			peerDependencies: {
				'@softistx/meilisearch': '^0.7.0',
				'@softistx/drizzle': '^1.0.0',
			},
			dependencies: { '@softistx/backup': '^1.0.0', zod: '^4.0.0' },
		});
		expect(problems).toHaveLength(2);
		expect(problems.join('\n')).toContain('@softistx/drizzle');
		expect(problems.join('\n')).toContain('@softistx/backup');
		expect(
			accessProblems({
				name: '@softistx/mongo-meilisearch',
				publishConfig: npmjs,
				peerDependencies: { '@softistx/mongo': '^0.30.0', mongodb: '>=7' },
			}),
		).toEqual([]);
	});

	test('a private package may depend on a public one', () => {
		expect(
			accessProblems({
				name: '@softistx/drizzle-meilisearch',
				publishConfig: {
					registry: 'https://npm.softistx.com',
					access: 'restricted',
				},
				peerDependencies: { '@softistx/meilisearch': '^0.7.0' },
			}),
		).toEqual([]);
	});

	test('refuses a package with no publishConfig', () => {
		expect(accessProblems({ name: '@softistx/drizzle' })).toHaveLength(1);
	});
});
