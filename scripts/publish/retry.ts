import type { Pkg, Registry } from './targets';

/** Waits before the 2nd and the 3rd attempt: 3 attempts in all. */
export const RETRY_DELAYS_MS: readonly number[] = [10_000, 30_000];

export type PublishResult = { ok: boolean; output: string };

/**
 * A npmjs answer that a later attempt can change: "Failed to save packument"
 * (a publish sent while the previous package is still being processed), a
 * 5xx, a 429 or a dropped connection. A 401, 403, 404 or 409 is not: waiting
 * does not fix a token, a name or a version.
 */
export function isTransientPublishError(output: string): boolean {
	return (
		/failed to save packument/i.test(output) ||
		/\b(?:E?5\d\d|E?429)\b/.test(output) ||
		/too many requests|bad gateway|service unavailable|gateway time-?out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up/i.test(
			output,
		)
	);
}

export type RetryDeps = {
	sleep: (ms: number) => Promise<void>;
	/** Asks the registry whether the version is there (throws when it cannot say). */
	isPublished: (pkg: Pkg, registry: Registry) => Promise<boolean>;
	log: (line: string) => void;
};

export type Attempted = PublishResult & {
	/** The publish failed but the registry has the version: it landed. */
	landed: boolean;
};

/**
 * Runs `attempt` (one `bun publish`) up to `delays.length + 1` times while it
 * fails with a transient answer. Before each retry it waits, then asks the
 * registry again: a version found there landed despite the error. A failure
 * that is not transient, or the last one, is returned as it is.
 */
export async function publishWithRetry(
	pkg: Pkg,
	registry: Registry,
	attempt: () => Promise<PublishResult>,
	deps: RetryDeps,
	delays: readonly number[] = RETRY_DELAYS_MS,
): Promise<Attempted> {
	let result = await attempt();
	for (const delay of delays) {
		if (result.ok || !isTransientPublishError(result.output)) break;
		deps.log(
			`  retry     ${pkg.name}@${pkg.version}: transient npmjs failure, next attempt in ${delay / 1000} s`,
		);
		await deps.sleep(delay);
		try {
			if (await deps.isPublished(pkg, registry)) {
				return { ...result, landed: true };
			}
		} catch {
			// An unreadable registry does not stop the retry.
		}
		result = await attempt();
	}
	return { ...result, landed: false };
}
