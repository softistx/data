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
 * Nothing is published to npm.softistx.com or GitHub Packages.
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

/** The wording of the answers that say the version is already there or staged. */
export const ALREADY_THERE =
	/previously staged version|cannot publish over|previously published/i;

/**
 * Several tag runs of one commit can send a version that another run has just
 * published and npm does not list yet. npm answers E409 "Cannot publish over
 * previously staged version", or 403 "You cannot publish over the previously
 * published versions": the version is there or on its way, not a failure. The
 * wording is required, so a 403 for a missing right still fails.
 */
export function isAlreadyPublishedError(output: string): boolean {
	return (
		/E409|409 Conflict|E403|403 Forbidden/i.test(output) &&
		ALREADY_THERE.test(output)
	);
}

/** What a `bun publish` run counts as: an "already there" answer is a skip, never a failure. */
export function publishVerdict(
	ok: boolean,
	output: string,
): 'published' | 'skipped' | 'failed' {
	if (ok) return 'published';
	return isAlreadyPublishedError(output) ? 'skipped' : 'failed';
}
