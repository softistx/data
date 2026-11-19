import { $ } from 'bun';
import { appendChangesetsOutput } from './changesets-output';
import { isPublished, publishTo } from './registry';
import {
	MIRROR,
	type Pkg,
	publishVerdict,
	type Registry,
	registriesFor,
	type Target,
} from './targets';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');

export type Outcome = 'published' | 'failed' | 'mirror-failed' | 'up-to-date';

export type Deps = {
	isPublished: typeof isPublished;
	publishTo: typeof publishTo;
	/** Creates the git tag; returns an error text when it could not. */
	tag: (tag: string) => Promise<string | null>;
};

const REAL_DEPS: Deps = {
	isPublished,
	publishTo,
	tag: async (tag) => {
		const r = await $`git tag --force ${tag}`.cwd(ROOT).quiet().nothrow();
		return r.exitCode === 0 ? null : r.stderr.toString().trim();
	},
};

type Step = 'skip' | 'published' | 'mirror-failed' | 'failed';

function logOutput(output: string): void {
	console.error(
		output
			.trim()
			.split('\n')
			.map((l) => `            ${l}`)
			.join('\n'),
	);
}

/**
 * One registry of one package: read, publish, verdict, log. A failure of the
 * mirror (after npmjs succeeded) is `mirror-failed`, never a primary `failed`.
 */
async function publishStep(
	pkg: Pkg,
	registry: Registry,
	configDir: string,
	deps: Deps,
): Promise<Step> {
	const id = `${pkg.name}@${pkg.version} on ${registry.label}`;
	const isMirror = registry === MIRROR;
	try {
		if (await deps.isPublished(pkg.name, pkg.version, registry)) {
			console.log(`  skip      ${id} (already published)`);
			return 'skip';
		}
	} catch (err) {
		const reason = err instanceof Error ? err.message : err;
		if (!isMirror) {
			console.error(`  FAILED    ${id}: ${reason}`);
			return 'failed';
		}
		console.error(`  MIRROR FAILED ${id}: ${reason}`);
		return 'mirror-failed';
	}
	const { ok, output } = await deps.publishTo(pkg, registry, configDir);
	const verdict = publishVerdict(ok, output);
	if (verdict === 'skipped') {
		console.log(`  skipped   ${id} (already published, staged)`);
		return 'skip';
	}
	if (verdict === 'failed') {
		// A mirror failure leaves npmjs published: loud, and the rerun skips
		// npmjs and retries only the mirror.
		console.error(
			isMirror
				? `  MIRROR FAILED ${id} (npmjs is published; rerun to retry the mirror)`
				: `  FAILED    ${id}`,
		);
		logOutput(output);
		return isMirror ? 'mirror-failed' : 'failed';
	}
	console.log(`  published ${id}`);
	return 'published';
}

/** Publishes one package to each registry its target names; tags it when something went out. */
export async function publishPackage(
	pkg: Pkg,
	target: Target,
	configDir: string,
	changesetsOutput = process.env.CHANGESETS_OUTPUT,
	deps: Deps = REAL_DEPS,
): Promise<Outcome> {
	let pkgPublished = false;
	let mirrorFailed = false;

	for (const registry of registriesFor(pkg, target)) {
		const step = await publishStep(pkg, registry, configDir, deps);
		// The primary failed: do not put the version on the mirror alone.
		if (step === 'failed') return 'failed';
		if (step === 'mirror-failed') mirrorFailed = true;
		if (step === 'published') pkgPublished = true;
	}
	if (!pkgPublished) return mirrorFailed ? 'mirror-failed' : 'up-to-date';

	// Kept for a manual run (the changesets/action machinery no workflow uses
	// any more): the tag `changeset publish` would make. `--force` because a
	// re-run after a partial failure must not stop on a tag it already made.
	const tag = `${pkg.name}@${pkg.version}`;
	const tagError = await deps.tag(tag);
	if (tagError !== null) {
		console.error(`  warning   could not tag ${tag}`);
		console.error(`            ${tagError}`);
	}

	// The line changesets/action@v1 parsed; `$CHANGESETS_OUTPUT` is its v2
	// form. Manual runs only.
	console.log(`New tag: ${tag}`);
	if (changesetsOutput) {
		await appendChangesetsOutput(changesetsOutput, pkg.name, tag);
	}
	return mirrorFailed ? 'mirror-failed' : 'published';
}
