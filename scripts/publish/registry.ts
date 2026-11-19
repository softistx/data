import { readFile, writeFile } from 'node:fs/promises';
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
 * `bun publish` for one package on one registry, with `publishConfig.registry`
 * pointed at it while the call runs (`--registry` alone is ignored when the
 * manifest has one). The manifest is restored whatever happens.
 */
export async function publishTo(
	pkg: Pkg,
	registry: Registry,
	dir: string,
	dryRun = process.env.PUBLISH_DRY_RUN === '1',
): Promise<{ ok: boolean; output: string }> {
	const config = join(dir, `${registry.tokenEnv}.bunfig.toml`);
	await Bun.write(config, publishBunfig(registry));
	const manifestPath = join(pkg.dir, 'package.json');
	const original = await readFile(manifestPath, 'utf8');
	const manifest = JSON.parse(original) as {
		publishConfig?: Record<string, unknown>;
	};
	manifest.publishConfig = {
		...manifest.publishConfig,
		registry: registry.url,
	};
	try {
		await writeFile(manifestPath, `${JSON.stringify(manifest, null, '\t')}\n`);
		const flags = [
			...(dryRun ? ['--dry-run'] : []),
			...(registry === NPMJS ? ['--access', 'public'] : []),
		];
		const result =
			await $`bun publish --config=${config} --registry=${registry.url} ${flags}`
				.cwd(pkg.dir)
				.quiet()
				.nothrow();
		return {
			ok: result.exitCode === 0,
			output: `${result.stdout.toString()}${result.stderr.toString()}`,
		};
	} finally {
		await writeFile(manifestPath, original);
	}
}
