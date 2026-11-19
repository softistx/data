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
 * and creates that git tag locally. This is the machinery of
 * `changesets/action`, which no workflow uses any more (release.yml only opens
 * the Version PR and publish.yml runs from a tag that already exists): it is
 * kept for a manual run, where `$CHANGESETS_OUTPUT` still receives one NDJSON
 * `git-tag` event per package.
 *
 * Dual publish (owner, 2026-11-14, until 2026-12-14): every version goes to the
 * self-hosted registry https://npm.softistx.com first (the primary, token
 * `$NPM_REGISTRY_PUBLISH_TOKEN`) and to GitHub Packages as well (token
 * `$GITHUB_TOKEN`). A version already on a registry is skipped there only, so
 * a re-run after a half-done publish completes the missing side.
 *
 * With no `--target` (publish.yml) both kinds go out in one run. `--target=npmjs` publishes only the packages whose
 * `publishConfig.registry` is npmjs, to npmjs (`$NPM_TOKEN`) and then, as the
 * same package, to the mirror npm.softistx.com (`$NPM_REGISTRY_PUBLISH_TOKEN`), each
 * step skipped when the version is already there; `--target=softistx` only the others,
 * to the two registries above.
 *
 * One tarball (issue #444): each package is packed once with `bun pm pack`
 * into a temp directory (deleted afterwards) and `bun publish <tarball>` sends
 * that same file to every registry, so `name@version` has the same sha512
 * everywhere. A pack per registry had different mtimes and file order, hence
 * a different integrity on each, and a lockfile resolved on one registry
 * failed on the other. After each publish the tarball's sha512 is compared
 * with the registry's `dist.integrity`; a difference is a warning, never a
 * failure (a version published earlier from another pack differs for good).
 *
 * Credentials never touch disk: each publish gets a throwaway bunfig that
 * names the registry and reads its token from the environment
 * (`token = "$VAR"`). Nothing is written to `~/.npmrc`. `PUBLISH_DRY_RUN=1` adds
 * `--dry-run` to every `bun publish` (the pack still happens).
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Counts, publishAll } from './publish/run';
import { type Pkg, parseTarget, registriesFor } from './publish/targets';

export {
	appendChangesetsOutput,
	changesetsGitTagEvent,
} from './publish/changesets-output';
export {
	isPublished,
	publishBunfig,
	publishFlags,
} from './publish/registry';
export {
	isAlreadyPublishedError,
	isNpmjsPackage,
	MIRROR,
	NPMJS,
	type Pkg,
	parseTarget,
	publishVerdict,
	REGISTRIES,
	type Registry,
	registriesFor,
} from './publish/targets';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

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

async function main(): Promise<void> {
	const target = parseTarget(process.argv.slice(2));
	const packages = inDependencyOrder(await readPackages()).filter(
		(p) => registriesFor(p, target).length > 0,
	);
	const configDir = await mkdtemp(join(tmpdir(), 'publish-bunfig-'));
	let counts: Counts;
	try {
		counts = await publishAll(packages, target, configDir);
	} finally {
		await rm(configDir, { recursive: true, force: true });
	}
	const { published, failed, mirrorFailed, upToDate } = counts;

	console.log(
		`\n${published} published, ${failed} failed, ` +
			`${mirrorFailed} mirror failed, ${upToDate} already up to date.`,
	);

	if (mirrorFailed > 0 && failed === 0) {
		console.error(
			'\nMIRROR FAILED: npmjs is published but npm.softistx.com is not. Rerun publish.yml:\n' +
				'npmjs is skipped and the mirror retried. Check NPM_REGISTRY_PUBLISH_TOKEN.',
		);
		process.exit(1);
	}
	if (failed > 0) {
		console.error(
			'\nA publish failed. A 401 or 403 means NPM_REGISTRY_PUBLISH_TOKEN\n' +
				'(npm.softistx.com), NPM_TOKEN (npmjs),\n' +
				'NPM_REGISTRY_PUBLISH_TOKEN (its npm.softistx.com mirror)\n' +
				'or GITHUB_TOKEN (`packages: write`, GitHub\n' +
				'Packages) lacks access. See AGENTS.md.',
		);
		process.exit(1);
	}
}

if (import.meta.main) {
	await main();
}
