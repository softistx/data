import { onRegistry } from './registry';
import { type SiblingManifest, siblingRangeProblems } from './siblings';
import { type Tarball, tarballProblems } from './tarball';

/**
 * What a published tarball may not contain, measured on Bun 1.4.0 rather than
 * assumed:
 *
 *   - a `link:`, `file:` or `workspace:` in a field a consumer installs.
 *     `devDependencies` are exempt: a consumer never installs a dependency's
 *     dev dependencies, so a `link:` there is untidy, not harmful. A
 *     `workspace:` left in a tarball means `bun pm pack` did not resolve it,
 *     and no registry can.
 *   - a **required** peer that is on no registry. This is the shape that once
 *     broke every consumer's install of nxgt-core with a 404. An *optional*
 *     peer is safe whatever its range; a required one is not.
 *   - a **sibling range other than the one its `workspace:` spec produces**
 *     beside the sibling's version in this workspace, which is what a stale
 *     `bun.lock` publishes; `siblings.ts` holds that check and why it is
 *     exact.
 *   - an **exact pin on a sibling package**. `workspace:*` publishes as the
 *     exact version, so a package would demand the exact
 *     sibling it was built with while the consumer's own caret range
 *     resolved to a newer one: two copies in one tree, and two
 *     `ValidationError` classes. `workspace:^` publishes
 *     as a caret range, which dedupes.
 *   - a **package that lists itself** in a field a consumer installs. None of
 *     the checks above see it: `@nxgt/material` shipped `"@nxgt/material": "."`
 *     for four months, and `.` is neither a `file:` prefix nor a digit. It is
 *     not inert — `.` resolves to the *consumer's* directory, so every install
 *     grew a second copy of the package reporting the consumer's own version,
 *     plus a `bun.lock` entry no manifest declared and `bun install` kept
 *     re-creating. A package self-references through its `name` and `exports`.
 *   - a **license other than MIT, or no `LICENSE` in the tarball**. npm only
 *     ships the `LICENSE` in the package's own directory, never the root's.
 *   - a **`files` entry the tarball does not hold**. npm skips an entry that
 *     matches nothing, so a `docs` folder renamed or a mistyped entry would
 *     publish without a word.
 *   - **test code**: a `*.spec.*`, a `*.test.*`, a snapshot, or a
 *     `<subject>.fixtures.*` file.
 *   - a **package not published privately to npm.softistx.com**: its
 *     `publishConfig` must name `https://npm.softistx.com` and
 *     `access: "restricted"` (a `PUBLIC_PACKAGES` entry names npmjs and
 *     `access: "public"` instead). `bun publish` reads the manifest, not the
 *     changeset config's `access`, and a package left on npmjs's defaults
 *     would be published where these packages must never go.
 */
export async function manifestProblems(
	tarballs: readonly Tarball[],
	sources: readonly SiblingManifest[],
): Promise<string[]> {
	const manifests = tarballs.map((t) => t.manifest);
	const problems = [
		...tarballs.flatMap(tarballProblems),
		...manifestShapeProblems(manifests),
		...siblingRangeProblems(manifests, sources),
		...manifests.flatMap(accessProblems),
	];
	const own = new Set(manifests.map((m) => m.name as string));

	for (const manifest of manifests) {
		const meta =
			(manifest.peerDependenciesMeta as Record<
				string,
				{ optional?: boolean }
			>) ?? {};
		for (const peer of Object.keys(
			(manifest.peerDependencies as Record<string, string>) ?? {},
		)) {
			if (meta[peer]?.optional || own.has(peer)) continue;
			if (!(await onRegistry(peer))) {
				problems.push(
					`${manifest.name}: peerDependencies.${peer} is required but is on no registry`,
				);
			}
		}
	}

	return problems;
}

/** The packages the owner made public on npmjs (2026-11-18); every other one is private. */
export const PUBLIC_PACKAGES: readonly string[] = [
	'@softistx/redis',
	'@softistx/mongo',
	'@softistx/mongo-meilisearch',
	'@softistx/meilisearch',
];

/** The `@softistx/*` dependencies and peers of a manifest that are not public. */
function privateSiblings(manifest: Record<string, unknown>): string[] {
	const found = new Set<string>();
	for (const field of ['dependencies', 'peerDependencies']) {
		const deps = (manifest[field] ?? {}) as Record<string, unknown>;
		for (const dep of Object.keys(deps)) {
			if (dep.startsWith('@softistx/') && !PUBLIC_PACKAGES.includes(dep)) {
				found.add(dep);
			}
		}
	}
	return [...found];
}

/**
 * A package whose `publishConfig` does not send it where it belongs: restricted
 * to npm.softistx.com (GitHub Packages receives a second copy from
 * `scripts/publish.ts`, not from the manifest), or, for a `PUBLIC_PACKAGES`
 * entry only, public on npmjs.
 */
export function accessProblems(manifest: Record<string, unknown>): string[] {
	const name = manifest.name as string;
	const config = manifest.publishConfig as Record<string, unknown> | undefined;
	if (PUBLIC_PACKAGES.includes(name)) {
		const problems: string[] = [];
		if (
			config?.registry !== 'https://registry.npmjs.org' ||
			config.access !== 'public'
		) {
			problems.push(
				`${name}: publishConfig must be { registry: "https://registry.npmjs.org", access: "public" }; ` +
					'this package is public on npmjs',
			);
		}
		// A public package must install without a token: none of its
		// @softistx dependencies or peers may stay private.
		for (const dep of privateSiblings(manifest)) {
			problems.push(
				`${name}: ${dep} is a dependency or peer but is not in PUBLIC_PACKAGES; ` +
					'a public package cannot require a private one',
			);
		}
		return problems;
	}
	return config?.registry === 'https://npm.softistx.com' &&
		config.access === 'restricted'
		? []
		: [
				`${name}: publishConfig must be { registry: "https://npm.softistx.com", access: "restricted" }; ` +
					'these packages are private',
			];
}

/**
 * Every check on the manifests' dependency fields that needs no network nor
 * the workspace: a `link:`, `file:` or `workspace:`, a package listing
 * itself, and an exact pin on a sibling. Pure, so it has specs.
 */
export function manifestShapeProblems(
	manifests: readonly Record<string, unknown>[],
): string[] {
	const own = new Set(manifests.map((m) => m.name as string));
	return manifests.flatMap((manifest) =>
		['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap(
			(field) =>
				Object.entries<string>(
					(manifest[field] as Record<string, string>) ?? {},
				).flatMap(([dep, range]) =>
					dependencyProblems(
						manifest.name as string,
						field,
						dep,
						String(range),
						own,
					),
				),
		),
	);
}

function dependencyProblems(
	name: string,
	field: string,
	dep: string,
	range: string,
	own: ReadonlySet<string>,
): string[] {
	const problems: string[] = [];
	if (/^(link|file):/.test(range)) {
		problems.push(`${name}: ${field}.${dep} = ${range}`);
	}
	if (range.startsWith('workspace:')) {
		problems.push(
			`${name}: ${field}.${dep} = ${range}, which \`bun pm pack\` should ` +
				'have resolved',
		);
	}
	if (dep === name) {
		problems.push(
			`${name}: ${field} lists itself as ${range}; a relative path ` +
				"there resolves to the CONSUMER's directory — " +
				'`exports` already makes the package self-referencing',
		);
	}
	if (own.has(dep) && /^\d/.test(range)) {
		problems.push(
			`${name}: ${field}.${dep} = ${range} pins a sibling exactly; ` +
				'use `workspace:^` so the consumer gets one copy',
		);
	}
	return problems;
}
