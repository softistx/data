/** Where every package is published: npmjs, public, and nowhere else. */

export type Registry = {
	/** Label for logs. */
	label: string;
	url: string;
	/** Environment variable holding the token that reads and publishes. */
	tokenEnv: string;
};

/**
 * The one registry (owner, 2026-11-19): every `@softistx/*` package is public
 * on npmjs and published from `publish.yml` with the org secret `NPM_TOKEN`.
 * npm.softistx.com and GitHub Packages receive nothing any more.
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
};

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
