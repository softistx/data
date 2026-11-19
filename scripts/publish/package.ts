import { $ } from 'bun';
import { appendChangesetsOutput } from './changesets-output';
import { isPublished, publishTo } from './registry';
import { type Pkg, publishVerdict, registriesFor } from './targets';

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');

export type Outcome = 'published' | 'failed' | 'up-to-date';

/** Publishes one package to each registry its target names; tags it when something went out. */
export async function publishPackage(
	pkg: Pkg,
	target: 'softistx' | 'npmjs',
	configDir: string,
	changesetsOutput = process.env.CHANGESETS_OUTPUT,
): Promise<Outcome> {
	let pkgPublished = false;

	for (const registry of registriesFor(pkg, target)) {
		if (await isPublished(pkg.name, pkg.version, registry)) {
			console.log(
				`  skip      ${pkg.name}@${pkg.version} on ${registry.label} (already published)`,
			);
			continue;
		}
		const { ok, output } = await publishTo(pkg, registry, configDir);
		const verdict = publishVerdict(ok, output);
		if (verdict === 'skipped') {
			console.log(
				`  skipped   ${pkg.name}@${pkg.version} on ${registry.label} (already published, staged)`,
			);
			continue;
		}
		if (verdict === 'failed') {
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
			return 'failed';
		}
		pkgPublished = true;
		console.log(`  published ${pkg.name}@${pkg.version} on ${registry.label}`);
	}
	if (!pkgPublished) return 'up-to-date';

	// `changesets/action` pushes this tag straight after, so create it here the
	// way `changeset publish` would. `--force` because a re-run after a partial
	// failure must not stop on a tag it already made.
	const tag = `${pkg.name}@${pkg.version}`;
	const tagged = await $`git tag --force ${tag}`.cwd(ROOT).quiet().nothrow();
	if (tagged.exitCode !== 0) {
		console.error(`  warning   could not tag ${tag}`);
		console.error(`            ${tagged.stderr.toString().trim()}`);
	}

	// v1 parsed this stdout line; keep it so a leftover runner still creates
	// GitHub releases. v2 reads `$CHANGESETS_OUTPUT` instead.
	console.log(`New tag: ${tag}`);
	if (changesetsOutput) {
		await appendChangesetsOutput(changesetsOutput, pkg.name, tag);
	}
	return 'published';
}
