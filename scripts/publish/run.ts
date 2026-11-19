import { type Outcome, publishPackage } from './package';
import type { Pkg, Target } from './targets';

export type Counts = {
	published: number;
	failed: number;
	mirrorFailed: number;
	upToDate: number;
};

type PublishOne = (
	pkg: Pkg,
	target: Target,
	configDir: string,
) => Promise<Outcome>;

/**
 * Publishes the packages in the order given (dependencies first). An error on
 * one package counts it as failed and the run goes on; a package that needs a
 * package that failed in this run is skipped and counted as failed too, so a
 * consumer is never put on a registry ahead of its dependency.
 */
export async function publishAll(
	packages: readonly Pkg[],
	target: Target,
	configDir: string,
	publishOne: PublishOne = publishPackage,
): Promise<Counts> {
	const counts: Counts = {
		published: 0,
		failed: 0,
		mirrorFailed: 0,
		upToDate: 0,
	};
	const failedNames = new Set<string>();
	for (const pkg of packages) {
		const blocker = [...pkg.deps].find((d) => failedNames.has(d));
		if (blocker) {
			console.error(
				`  SKIPPED   ${pkg.name}@${pkg.version}: its dependency ${blocker} failed in this run`,
			);
			counts.failed++;
			failedNames.add(pkg.name);
			continue;
		}
		let outcome: Outcome;
		try {
			outcome = await publishOne(pkg, target, configDir);
		} catch (err) {
			console.error(
				`  FAILED    ${pkg.name}@${pkg.version}: ${err instanceof Error ? err.message : err}`,
			);
			outcome = 'failed';
		}
		if (outcome === 'failed') {
			counts.failed++;
			failedNames.add(pkg.name);
		} else if (outcome === 'mirror-failed') counts.mirrorFailed++;
		else if (outcome === 'published') counts.published++;
		else counts.upToDate++;
	}
	return counts;
}
