import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishTo } from './registry';
import { packPackage, remoteIntegrity, sha512Integrity } from './tarball';
import { NPMJS, type Pkg, type Registry } from './targets';

describe('sha512Integrity', () => {
	test('is the sha512 of the bytes in the dist.integrity form', () => {
		const bytes = new TextEncoder().encode('tarball');
		expect(sha512Integrity(bytes)).toBe(
			`sha512-${createHash('sha512').update('tarball').digest('base64')}`,
		);
	});
});

describe('remoteIntegrity', () => {
	const reply = (body: unknown, status = 200) =>
		(async () =>
			new Response(JSON.stringify(body), {
				status,
			})) as unknown as typeof fetch;

	test('reads dist.integrity of the version', async () => {
		process.env[NPMJS.tokenEnv] = 'token';
		const fetcher = reply({
			versions: { '1.0.0': { dist: { integrity: 'sha512-abc' } } },
		});
		expect(await remoteIntegrity('@softistx/x', '1.0.0', NPMJS, fetcher)).toBe(
			'sha512-abc',
		);
		expect(await remoteIntegrity('@softistx/x', '2.0.0', NPMJS, fetcher)).toBe(
			null,
		);
	});

	test('is null on a 404 or without a token', async () => {
		process.env[NPMJS.tokenEnv] = 'token';
		expect(
			await remoteIntegrity('@softistx/x', '1.0.0', NPMJS, reply({}, 404)),
		).toBe(null);
		delete process.env[NPMJS.tokenEnv];
		expect(
			await remoteIntegrity('@softistx/x', '1.0.0', NPMJS, reply({})),
		).toBe(null);
	});
});

describe('packPackage and publishTo against local mock registries', () => {
	test('publishTo sends the bytes of the packed file, to each registry it is given', async () => {
		const root = await mkdtemp(join(tmpdir(), 'tarball-spec-'));
		const servers: ReturnType<typeof Bun.serve>[] = [];
		try {
			const dir = join(root, 'pkg');
			await mkdir(dir);
			await writeFile(
				join(dir, 'package.json'),
				JSON.stringify({ name: '@softistx/mock', version: '1.0.0' }),
			);
			await writeFile(join(dir, 'index.js'), 'export {};\n');
			const pkg: Pkg = {
				name: '@softistx/mock',
				version: '1.0.0',
				dir,
				deps: new Set(),
			};
			const tarball = await packPackage(pkg, root);
			const received: string[] = [];
			const registries: Registry[] = [];
			for (const [i, tokenEnv] of ['MOCK_TOKEN_A', 'MOCK_TOKEN_B'].entries()) {
				process.env[tokenEnv] = 'token';
				const server = Bun.serve({
					port: 0,
					fetch: async (req) => {
						const body = (await req.json()) as {
							_attachments: Record<string, { data: string }>;
						};
						const [attachment] = Object.values(body._attachments);
						received.push(
							sha512Integrity(Buffer.from(attachment?.data ?? '', 'base64')),
						);
						return new Response('{}');
					},
				});
				servers.push(server);
				registries.push({
					label: `mock ${i}`,
					url: `http://127.0.0.1:${server.port}`,
					tokenEnv,
				});
			}
			for (const registry of registries) {
				const r = await publishTo(pkg, registry, root, tarball.path, false);
				expect(r.ok).toBe(true);
			}
			expect(received).toEqual([tarball.integrity, tarball.integrity]);
		} finally {
			for (const s of servers) await s.stop(true);
			await rm(root, { recursive: true, force: true });
		}
	}, 60_000);
});
