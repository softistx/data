import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import { appendChangesetsOutput } from './changesets-output';
import { isPublished, publishTo } from './registry';
import { publishWithRetry } from './retry';
import { packPackage, remoteIntegrity, type Tarball } from './tarball';
import { NPMJS, type Pkg, publishVerdict } from './targets';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');

export type Outcome = 'published' | 'failed' | 'up-to-date';

export type Deps = {
	isPublished: typeof isPublished;
	publishTo: typeof publishTo;
	/** Packs the package once into the directory given. */
	pack: typeof packPackage;
	/** `dist.integrity` of a version on a registry, null when unreadable. */
	remoteIntegrity: typeof remoteIntegrity;
	/** Creates the git tag; returns an error text when it could not. */
	tag: (tag: string) => Promise<string | null>;
	/** The wait between two attempts of a transient failure. */
	sleep: (ms: number) => Promise<void>;
};

const REAL_DEPS: Deps = {
	isPublished,
	publishTo,
	pack: packPackage,
	remoteIntegrity,
	sleep: (ms) => Bun.sleep(ms),
	tag: async (tag) => {
		const r = await $`git tag --force ${tag}`.cwd(ROOT).quiet().nothrow();
		return r.exitCode === 0 ? null : r.stderr.toString().trim();
	},
};

/**
 * Compares the tarball's sha512 with npmjs's `dist.integrity`. A mismatch is a
 * warning, never a failure: a version published earlier from another pack
 * legitimately differs, and nothing here can change it.
 */
async function checkIntegrity(pkg: Pkg, tarball: Tarball, deps: Deps) {
	const id = `${pkg.name}@${pkg.version} on ${NPMJS.label}`;
	try {
		const remote = await deps.remoteIntegrity(pkg.name, pkg.version, NPMJS);
		if (remote === null || remote === tarball.integrity) return;
		console.error(
			`  warning   ${id}: integrity ${remote} differs from this pack's ${tarball.integrity}`,
		);
	} catch {
		// An unreadable registry says nothing about the bytes.
	}
}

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
 * Publishes one package to npmjs and tags it when something went out. The
 * package is packed once, only when npmjs does not have the version yet, and
 * that tarball is what `bun publish` sends; it is deleted after. A transient
 * npmjs failure is retried (see `retry.ts`). An "already there" answer (E409
 * "previously staged", or 403 "previously published") is a skip with no
 * integrity check (another run's pack differs by mtime alone and would warn
 * every time).
 */
export async function publishPackage(
	pkg: Pkg,
	configDir: string,
	changesetsOutput = process.env.CHANGESETS_OUTPUT,
	deps: Deps = REAL_DEPS,
): Promise<Outcome> {
	const id = `${pkg.name}@${pkg.version} on ${NPMJS.label}`;
	let packDir: string | null = null;
	try {
		try {
			if (await deps.isPublished(pkg.name, pkg.version, NPMJS)) {
				console.log(`  skip      ${id} (already published)`);
				return 'up-to-date';
			}
		} catch (err) {
			console.error(
				`  FAILED    ${id}: ${err instanceof Error ? err.message : err}`,
			);
			return 'failed';
		}
		packDir = await mkdtemp(join(tmpdir(), 'publish-pack-'));
		const tarball = await deps.pack(pkg, packDir);
		const { ok, output, landed } = await publishWithRetry(
			pkg,
			NPMJS,
			() => deps.publishTo(pkg, NPMJS, configDir, tarball.path),
			{
				sleep: deps.sleep,
				isPublished: (p, r) => deps.isPublished(p.name, p.version, r),
				log: (line) => console.error(line),
			},
		);
		const verdict = landed ? 'published' : publishVerdict(ok, output);
		if (verdict === 'skipped') {
			console.log(`  skipped   ${id} (already published by another run)`);
			return 'up-to-date';
		}
		if (verdict === 'failed') {
			console.error(`  FAILED    ${id}`);
			logOutput(output);
			return 'failed';
		}
		console.log(`  published ${id}`);
		if (process.env.PUBLISH_DRY_RUN !== '1') {
			await checkIntegrity(pkg, tarball, deps);
		}
	} finally {
		if (packDir !== null) await rm(packDir, { recursive: true, force: true });
	}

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
	return 'published';
}
