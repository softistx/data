/** Where each package is published: the registries, and which target (publish.ts run) takes which package. */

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
 * `publishConfig.registry` names it goes there and then to `MIRROR`, from
 * `publish.yml` (tokens `NPM_TOKEN` and `NPM_REGISTRY_PUBLISH_TOKEN`); every other package goes to
 * `REGISTRIES`, from the same workflow.
 */
export const NPMJS: Registry = {
	label: 'npmjs',
	url: 'https://registry.npmjs.org',
	tokenEnv: 'NPM_TOKEN',
};

/**
 * npm.softistx.com as the mirror of an npmjs package (issue #419): consumers
 * route the whole `@softistx` scope there, so a package public on npmjs must
 * be on it too, as the same tarball. Authenticated with
 * `$NPM_REGISTRY_PUBLISH_TOKEN` (the org secret with publish rights, which
 * `publish.yml` passes; the install token `NPM_REGISTRY_TOKEN` cannot publish).
 */
export const MIRROR: Registry = {
	label: 'npm.softistx.com (mirror)',
	url: 'https://npm.softistx.com',
	tokenEnv: 'NPM_REGISTRY_PUBLISH_TOKEN',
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

/** The registries a package goes to in this run (an npmjs package: npmjs, then its mirror); none when the run is the other target's. */
export function registriesFor(
	pkg: Pick<Pkg, 'registry'>,
	target: Target,
): readonly Registry[] {
	const npmjs = isNpmjsPackage(pkg);
	if (target === 'npmjs') return npmjs ? [NPMJS, MIRROR] : [];
	if (target === 'softistx') return npmjs ? [] : REGISTRIES;
	return npmjs ? [NPMJS, MIRROR] : REGISTRIES;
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

/** What a `bun publish` run counts as: the E409 "staged" answer is a skip, never a failure. */
export function publishVerdict(
	ok: boolean,
	output: string,
): 'published' | 'skipped' | 'failed' {
	if (ok) return 'published';
	return isAlreadyPublishedError(output) ? 'skipped' : 'failed';
}

/** Which packages a run takes: `all` (no flag), only the npmjs ones, or only the others. */
export type Target = 'all' | 'softistx' | 'npmjs';

/** `--target=npmjs` or `--target=softistx`; no flag is `all`, anything else throws. */
export function parseTarget(argv: readonly string[]): Target {
	let target: Target = 'all';
	for (const arg of argv) {
		if (arg !== '--target' && !arg.startsWith('--target=')) continue;
		const value = arg.slice('--target='.length);
		if (value !== 'npmjs' && value !== 'softistx') {
			throw new Error(`unknown --target ${JSON.stringify(arg.slice(9))}`);
		}
		target = value;
	}
	return target;
}
