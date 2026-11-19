import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import type { Pkg, Registry } from './targets';

/** A package packed once: the same file goes to every registry. */
export type Tarball = {
	path: string;
	/** `sha512-<base64>`, the form of a registry's `dist.integrity`. */
	integrity: string;
};

/** The `dist.integrity` form of the sha512 of some bytes. */
export function sha512Integrity(bytes: Uint8Array): string {
	return `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
}

/**
 * `bun pm pack` of one package into `dir`, once. Each pack has its own mtimes
 * and file order, so packing per registry gave the same `name@version` a
 * different sha512 on each (issue #444); every registry now receives this one
 * file. `bun pm pack` is also what rewrites `workspace:^` into a real range.
 */
export async function packPackage(pkg: Pkg, dir: string): Promise<Tarball> {
	const path = join(dir, 'package.tgz');
	const result = await $`bun pm pack --filename ${path} --quiet`
		.cwd(pkg.dir)
		.quiet()
		.nothrow();
	if (result.exitCode !== 0) {
		throw new Error(
			`bun pm pack failed for ${pkg.name}: ${result.stderr.toString().trim()}`,
		);
	}
	return { path, integrity: sha512Integrity(await readFile(path)) };
}

/**
 * The `dist.integrity` a registry holds for a version, or null when it cannot
 * be read (no such version, no `integrity`, a non-200 answer, no token).
 */
export async function remoteIntegrity(
	name: string,
	version: string,
	registry: Registry,
	fetcher: typeof fetch = fetch,
): Promise<string | null> {
	const token = process.env[registry.tokenEnv];
	if (!token) return null;
	const res = await fetcher(`${registry.url}/${name.replace('/', '%2F')}`, {
		headers: { authorization: `Bearer ${token}` },
	});
	if (!res.ok) return null;
	const doc = (await res.json().catch(() => null)) as {
		versions?: Record<string, { dist?: { integrity?: string } } | undefined>;
	} | null;
	return doc?.versions?.[version]?.dist?.integrity ?? null;
}
