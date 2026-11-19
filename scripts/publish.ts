#!/usr/bin/env bun
/**
 * Publishes every package whose current version is not on the registry yet,
 * in dependency order, with `bun publish`.
 *
 * This exists instead of `changeset publish` because Changesets shells out to
 * `npm publish`, and Bun is the package manager for this repository: the
 * lockfile is `bun.lock`, `bun pm pack` is what rewrites `workspace:*` into a
 * real version, and `verify:artifacts` reproduces a Bun install specifically.
 * Publishing with a different package manager than the one everything else is
 * verified against is how you ship an artifact nobody tested.
 *
 * `changeset version` still does the versioning and the changelogs — it is
 * pure bookkeeping and touches no registry. Only the publish step is ours.
 *
 * Output format: every published package prints `New tag: <name>@<version>`
 * (what `changesets/action@v1` parsed) and, when `$CHANGESETS_OUTPUT` is set,
 * appends one NDJSON `git-tag` event for `@v2`. Do not drop either without
 * checking the action version in `.github/workflows/release.yml`. The action
 * then pushes that tag, so it has to *exist*. `changeset publish` creates it;
 * announcing one without creating it fails the release after every package is
 * already on the registry, which is the worst place to fail.
 *
 * Dual publish (owner, 2026-11-14, until 2026-12-14): every version goes to the
 * self-hosted registry https://npm.softistx.com first (the primary, token
 * `$NPM_REGISTRY_PUBLISH_TOKEN`) and to GitHub Packages as well (token
 * `$GITHUB_TOKEN`). A version already on a registry is skipped there only, so
 * a re-run after a half-done publish completes the missing side.
 *
 * `--target=npmjs` (publish.yml) publishes only the packages whose
 * `publishConfig.registry` is npmjs, with `$NPM_TOKEN`; without it only the
 * others, to the two registries above.
 *
 * Credentials never touch disk: each publish gets a throwaway bunfig that
 * names the registry and reads its token from the environment
 * (`token = "$VAR"`). Nothing is written to `~/.npmrc`. `PUBLISH_DRY_RUN=1` adds
 * `--dry-run` to every `bun publish`.
 */

import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';

/** One NDJSON event `changesets/action@v2` reads from `$CHANGESETS_OUTPUT`. */
export function changesetsGitTagEvent(
	packageName: string,
	tag: string,
): string {
	return `${JSON.stringify({ type: 'git-tag', tag, packageName })}\n`;
}

export async function appendChangesetsOutput(
	outputPath: string,
	packageName: string,
	tag: string,
): Promise<void> {
	await appendFile(outputPath, changesetsGitTagEvent(packageName, tag));
}

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
export type Registry = {
	/** Label for logs. */
	label: string;
	url: string;
	/** Environment variable holding the token that reads and publishes. */
	tokenEnv: string;
};

/** The primary first: a version is never on GitHub Packages alone. */
export const REGISTRIES: readonly Registry[] = [
	{
		label: 'npm.softistx.com',
		url: 'https://npm.softistx.com',
		tokenEnv: 'NPM_REGISTRY_PUBLISH_TOKEN',
	},
	{
		label: 'GitHub Packages',
		url: 'https://npm.pkg.github.com',
		tokenEnv: 'GITHUB_TOKEN',
	},
];

/**
 * The public registry (owner, 2026-11-18): a package whose
 * `publishConfig.registry` names it goes there only, from `publish.yml`
 * (`--target=npmjs`, token `NPM_TOKEN`); the release workflow publishes every
 * other package to `REGISTRIES` and leaves it alone.
 */
export const NPMJS: Registry = {
	label: 'npmjs',
	url: 'https://registry.npmjs.org',
	tokenEnv: 'NPM_TOKEN',
};

export type Pkg = {
	name: string;
	version: string;
	dir: string;
	deps: Set<string>;
	/** `publishConfig.registry`, when the manifest names one. */
	registry?: string;
};

/** Whether the manifest sends this package to npmjs. */
export function isNpmjsPackage(pkg: Pick<Pkg, 'registry'>): boolean {
	return pkg.registry?.replace(/\/$/, '') === NPMJS.url;
}

/** The registries a package goes to in this run; none when the run is the other target's. */
export function registriesFor(
	pkg: Pick<Pkg, 'registry'>,
	target: 'softistx' | 'npmjs',
): readonly Registry[] {
	if (target === 'npmjs') return isNpmjsPackage(pkg) ? [NPMJS] : [];
	return isNpmjsPackage(pkg) ? [] : REGISTRIES;
}

/**
 * npm answers E409 "Cannot publish over previously staged version" when the
 * version was just published and is not yet visible (several tag runs of one
 * commit): the version is on its way, not a failure.
 */
export function isAlreadyPublishedError(output: string): boolean {
	return (
		/E409|409 Conflict/i.test(output) &&
		/previously staged version|cannot publish over/i.test(output)
	);
}

async function readPackages(): Promise<Pkg[]> {
	const pkgs: Pkg[] = [];
	for (const rel of [
		...new Bun.Glob('packages/*/package.json').scanSync(ROOT),
	].sort()) {
		const m = await Bun.file(join(ROOT, rel)).json();
		if (m.private) continue;
		const deps = new Set<string>();
		for (const field of ['dependencies', 'peerDependencies']) {
			for (const dep of Object.keys(m[field] ?? {})) {
				if (dep.startsWith('@softistx/')) deps.add(dep);
			}
		}
		pkgs.push({
			name: m.name,
			version: m.version,
			dir: join(ROOT, rel.replace(/\/package\.json$/, '')),
			deps,
			registry: m.publishConfig?.registry,
		});
	}
	return pkgs;
}

/** Dependencies first, so a consumer is never on the registry before its dependency. */
export function inDependencyOrder(pkgs: Pkg[]): Pkg[] {
	const byName = new Map(pkgs.map((p) => [p.name, p]));
	const done = new Set<string>();
	const order: Pkg[] = [];
	while (order.length < pkgs.length) {
		const ready = pkgs.filter(
			(p) =>
				!done.has(p.name) &&
				[...p.deps].every((d) => !byName.has(d) || done.has(d)),
		);
		if (ready.length === 0) {
			const stuck = pkgs.filter((p) => !done.has(p.name)).map((p) => p.name);
			throw new Error(`dependency cycle between: ${stuck.join(', ')}`);
		}
		for (const p of ready) {
			order.push(p);
			done.add(p.name);
		}
	}
	return order;
}

/**
 * Already on this registry at this exact version? Then there is nothing to do
 * there. Neither registry has a per-version document, so this reads the
 * package's document and looks the version up. Only a 404 means "never
 * published"; a 401 or 403 is a token problem and throws rather than letting
 * `bun publish` try a version that may exist.
 */
export async function isPublished(
	name: string,
	version: string,
	registry: Registry,
	fetcher: typeof fetch = fetch,
): Promise<boolean> {
	const token = process.env[registry.tokenEnv];
	if (!token) {
		throw new Error(
			`${registry.tokenEnv} is unset: it authenticates the ${registry.label} reads and publishes`,
		);
	}
	const res = await fetcher(`${registry.url}/${name.replace('/', '%2F')}`, {
		headers: { authorization: `Bearer ${token}` },
	});
	if (res.status === 404) return false;
	if (!res.ok) {
		throw new Error(
			`${name}: ${registry.label} answered ${res.status} (a 401 or 403 means ${registry.tokenEnv} lacks publish access)`,
		);
	}
	const doc = (await res.json().catch(() => null)) as {
		versions?: Record<string, unknown>;
	} | null;
	return doc?.versions?.[version] !== undefined;
}

/** The throwaway bunfig that points the `@softistx` scope at one registry. */
export function publishBunfig(registry: Registry): string {
	return `[install.scopes]\n"@softistx" = { url = "${registry.url}/", token = "$${registry.tokenEnv}" }\n`;
}

/**
 * `bun publish` for one package on one registry, with `publishConfig.registry`
 * pointed at it while the call runs (`--registry` alone is ignored when the
 * manifest has one). The manifest is restored whatever happens.
 */
async function publishTo(
	pkg: Pkg,
	registry: Registry,
	dir: string,
	dryRun = process.env.PUBLISH_DRY_RUN === '1',
): Promise<{ ok: boolean; output: string }> {
	const config = join(dir, `${registry.tokenEnv}.bunfig.toml`);
	await Bun.write(config, publishBunfig(registry));
	const manifestPath = join(pkg.dir, 'package.json');
	const original = await readFile(manifestPath, 'utf8');
	const manifest = JSON.parse(original) as {
		publishConfig?: Record<string, unknown>;
	};
	manifest.publishConfig = {
		...manifest.publishConfig,
		registry: registry.url,
	};
	try {
		await writeFile(manifestPath, `${JSON.stringify(manifest, null, '\t')}\n`);
		const flags = [
			...(dryRun ? ['--dry-run'] : []),
			...(registry === NPMJS ? ['--access', 'public'] : []),
		];
		const result =
			await $`bun publish --config=${config} --registry=${registry.url} ${flags}`
				.cwd(pkg.dir)
				.quiet()
				.nothrow();
		return {
			ok: result.exitCode === 0,
			output: `${result.stdout.toString()}${result.stderr.toString()}`,
		};
	} finally {
		await writeFile(manifestPath, original);
	}
}

async function main(): Promise<void> {
	const target = process.argv.includes('--target=npmjs') ? 'npmjs' : 'softistx';
	const packages = inDependencyOrder(await readPackages()).filter(
		(p) => registriesFor(p, target).length > 0,
	);
	let published = 0;
	let failed = 0;
	const changesetsOutput = process.env.CHANGESETS_OUTPUT;

	const configDir = await mkdtemp(join(tmpdir(), 'publish-bunfig-'));

	try {
		for (const pkg of packages) {
			let pkgFailed = false;
			let pkgPublished = false;

			for (const registry of registriesFor(pkg, target)) {
				if (await isPublished(pkg.name, pkg.version, registry)) {
					console.log(
						`  skip      ${pkg.name}@${pkg.version} on ${registry.label} (already published)`,
					);
					continue;
				}
				const { ok, output } = await publishTo(pkg, registry, configDir);
				if (!ok && isAlreadyPublishedError(output)) {
					console.log(
						`  skipped   ${pkg.name}@${pkg.version} on ${registry.label} (already published, staged)`,
					);
					continue;
				}
				if (ok) {
					pkgPublished = true;
					console.log(
						`  published ${pkg.name}@${pkg.version} on ${registry.label}`,
					);
				} else {
					pkgFailed = true;
					console.error(
						`  FAILED    ${pkg.name}@${pkg.version} on ${registry.label}`,
					);
					console.error(
						output
							.trim()
							.split('\n')
							.map((l) => `            ${l}`)
							.join('\n'),
					);
					// The primary failed: do not put the version on the mirror alone.
					break;
				}
			}

			if (pkgFailed) {
				failed++;
			} else if (pkgPublished) {
				published++;
				// `changesets/action` pushes this tag straight after, so create it
				// here the way `changeset publish` would. `--force` because a re-run
				// after a partial failure must not stop on a tag it already made.
				const tag = `${pkg.name}@${pkg.version}`;
				const tagged = await $`git tag --force ${tag}`
					.cwd(ROOT)
					.quiet()
					.nothrow();
				if (tagged.exitCode !== 0) {
					console.error(`  warning   could not tag ${tag}`);
					console.error(`            ${tagged.stderr.toString().trim()}`);
				}

				// v1 parsed this stdout line; keep it so a leftover runner still
				// creates GitHub releases. v2 reads `$CHANGESETS_OUTPUT` instead.
				console.log(`New tag: ${tag}`);
				if (changesetsOutput) {
					await appendChangesetsOutput(changesetsOutput, pkg.name, tag);
				}
			}
		}
	} finally {
		await rm(configDir, { recursive: true, force: true });
	}

	console.log(
		`\n${published} published, ${failed} failed, ` +
			`${packages.length - published - failed} already up to date.`,
	);

	if (failed > 0) {
		console.error(
			'\nA publish failed. A 401 or 403 means NPM_REGISTRY_PUBLISH_TOKEN\n' +
				'(npm.softistx.com), NPM_TOKEN (npmjs, `--target=npmjs`)\n' +
				'or GITHUB_TOKEN (`packages: write`, GitHub\n' +
				'Packages) lacks access. See AGENTS.md.',
		);
		process.exit(1);
	}
}

if (import.meta.main) {
	await main();
}
