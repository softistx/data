import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import { appendChangesetsOutput } from './changesets-output';
import { isPublished, publishTo } from './registry';
import { packPackage, remoteIntegrity, type Tarball } from './tarball';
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
	/** Packs the package once into the directory given. */
	pack: typeof packPackage;
	/** `dist.integrity` of a version on a registry, null when unreadable. */
	remoteIntegrity: typeof remoteIntegrity;
	/** Creates the git tag; returns an error text when it could not. */
	tag: (tag: string) => Promise<string | null>;
};

const REAL_DEPS: Deps = {
	isPublished,
	publishTo,
	pack: packPackage,
	remoteIntegrity,
	tag: async (tag) => {
		const r = await $`git tag --force ${tag}`.cwd(ROOT).quiet().nothrow();
		return r.exitCode === 0 ? null : r.stderr.toString().trim();
	},
};

/** The one pack of a package: made when a registry first needs it, then reused. */
type Tarballs = {
	get: () => Promise<Tarball>;
	/** The pack when one was already made in this run, else null. */
	made: () => Promise<Tarball | null>;
};

/**
 * Compares the tarball's sha512 with the registry's `dist.integrity`. A
 * mismatch is a warning, never a failure: a version published earlier from
 * another pack legitimately differs, and nothing here can change it.
 */
async function checkIntegrity(
	pkg: Pkg,
	registry: Registry,
	tarball: Tarball,
	deps: Deps,
): Promise<void> {
	const id = `${pkg.name}@${pkg.version} on ${registry.label}`;
	try {
		const remote = await deps.remoteIntegrity(pkg.name, pkg.version, registry);
		if (remote === null || remote === tarball.integrity) return;
		console.error(
			`  warning   ${id}: integrity ${remote} differs from this pack's ${tarball.integrity}`,
		);
	} catch {
		// An unreadable registry says nothing about the bytes.
	}
}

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
	tarballs: Tarballs,
	deps: Deps,
): Promise<Step> {
	const id = `${pkg.name}@${pkg.version} on ${registry.label}`;
	const isMirror = registry === MIRROR;
	try {
		if (await deps.isPublished(pkg.name, pkg.version, registry)) {
			console.log(`  skip      ${id} (already published)`);
			// Compared only against a pack already made in this run (a sibling
			// registry took it): a fresh pack of an up-to-date package would
			// differ by mtime alone and warn on every run.
			const made = await tarballs.made();
			if (made) await checkIntegrity(pkg, registry, made, deps);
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
	const tarball = await tarballs.get();
	const { ok, output } = await deps.publishTo(
		pkg,
		registry,
		configDir,
		tarball.path,
	);
	const verdict = publishVerdict(ok, output);
	if (verdict === 'skipped') {
		console.log(`  skipped   ${id} (already published, staged)`);
		await checkIntegrity(pkg, registry, tarball, deps);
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
	if (process.env.PUBLISH_DRY_RUN !== '1') {
		await checkIntegrity(pkg, registry, tarball, deps);
	}
	return 'published';
}

/**
 * Publishes one package to each registry its target names; tags it when
 * something went out. The package is packed once, when the first registry
 * needs it, and that one tarball goes to every registry; it is deleted after.
 */
export async function publishPackage(
	pkg: Pkg,
	target: Target,
	configDir: string,
	changesetsOutput = process.env.CHANGESETS_OUTPUT,
	deps: Deps = REAL_DEPS,
): Promise<Outcome> {
	let pkgPublished = false;
	let mirrorFailed = false;

	let packDir: string | null = null;
	let packed: Promise<Tarball> | null = null;
	const tarballs: Tarballs = {
		get: () => {
			packed ??= (async () => {
				packDir = await mkdtemp(join(tmpdir(), 'publish-pack-'));
				return deps.pack(pkg, packDir);
			})();
			return packed;
		},
		made: async () => (packed ? await packed : null),
	};

	try {
		for (const registry of registriesFor(pkg, target)) {
			const step = await publishStep(pkg, registry, configDir, tarballs, deps);
			// The primary failed: do not put the version on the mirror alone.
			if (step === 'failed') return 'failed';
			if (step === 'mirror-failed') mirrorFailed = true;
			if (step === 'published') pkgPublished = true;
		}
	} finally {
		if (packDir !== null) await rm(packDir, { recursive: true, force: true });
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
