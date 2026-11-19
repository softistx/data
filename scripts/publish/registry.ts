import { join } from 'node:path';
import { $ } from 'bun';
import { NPMJS, type Pkg, type Registry } from './targets';

/**
 * Already on this registry at this exact version? Then there is nothing to do
 * there. Neither registry has a per-version document, so this reads the
 * package's document and looks the version up. Only a 404 means "never
 * published"; a 401 or 403 is a token problem and throws rather than letting
 * `bun publish` try a version that may exist.
 */
export async function isPublished(
	name: string,
	version: string,
	registry: Registry,
	fetcher: typeof fetch = fetch,
): Promise<boolean> {
	const token = process.env[registry.tokenEnv];
	if (!token) {
		throw new Error(
			`${registry.tokenEnv} is unset: it authenticates the ${registry.label} reads and publishes`,
		);
	}
	const res = await fetcher(`${registry.url}/${name.replace('/', '%2F')}`, {
		headers: { authorization: `Bearer ${token}` },
	});
	if (res.status === 404) return false;
	if (!res.ok) {
		throw new Error(
			`${name}: ${registry.label} answered ${res.status} (a 401 or 403 means ${registry.tokenEnv} lacks publish access)`,
		);
	}
	const doc = (await res.json().catch(() => null)) as {
		versions?: Record<string, unknown>;
	} | null;
	return doc?.versions?.[version] !== undefined;
}

/** The throwaway bunfig that points the `@softistx` scope at one registry. */
export function publishBunfig(registry: Registry): string {
	return `[install.scopes]\n"@softistx" = { url = "${registry.url}/", token = "$${registry.tokenEnv}" }\n`;
}

/** The flags of one `bun publish`: npmjs is public, the private registries take none. */
export function publishFlags(registry: Registry, dryRun: boolean): string[] {
	return [
		...(dryRun ? ['--dry-run'] : []),
		...(registry.url === NPMJS.url ? ['--access', 'public'] : []),
	];
}

/**
 * `bun publish <tarball>` on one registry: the tarball packed once for every
 * registry, never a pack of its own. `--registry` decides the destination
 * (measured on Bun 1.4.4: it wins over the `publishConfig.registry` of the
 * manifest in the working directory and of the tarball), so no manifest is
 * edited. The call runs in the package directory, which `bun publish` needs
 * to find its project and the bunfig's scope.
 */
export async function publishTo(
	pkg: Pkg,
	registry: Registry,
	dir: string,
	tarball: string,
	dryRun = process.env.PUBLISH_DRY_RUN === '1',
): Promise<{ ok: boolean; output: string }> {
	const config = join(dir, `${registry.tokenEnv}.bunfig.toml`);
	await Bun.write(config, publishBunfig(registry));
	const flags = publishFlags(registry, dryRun);
	const result =
		await $`bun publish ${tarball} --config=${config} --registry=${registry.url} ${flags}`
			.cwd(pkg.dir)
			.quiet()
			.nothrow();
	return {
		ok: result.exitCode === 0,
		output: `${result.stdout.toString()}${result.stderr.toString()}`,
	};
}
