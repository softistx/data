import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'bun:test';
import { startTestS3, type TestS3 } from '@softistx/s3/testing';
import { S3Client } from 'bun';
import { bindBackup } from '../src/backups/bind-backup';
import { generateSigningKeys, type SigningKeys } from '../src/crypto/signing';
import { defineBackup } from '../src/definition/define-backup';
import { s3Repository } from '../src/repository/s3';
import { type S3Target, s3Request } from '../src/repository/s3-request';
import type { Repository } from '../src/repository/types';
import { folder, type KeyPair, keyPair } from './fixtures';

/** The repository's `.cache/seaweedfs`, which `scripts/seaweedfs.ts` fills. */
const SEAWEEDFS_CACHE = new URL('../../../.cache/seaweedfs', import.meta.url)
	.pathname;

/**
 * A SeaweedFS for one spec file, with a versioned bucket emptied of every
 * version before each spec. It does not enforce rights, so `noDelete`
 * stands for credentials that may not delete.
 */
export function versionedS3() {
	let server: TestS3;
	let target: S3Target;
	let client: S3Client;
	let tmp: Awaited<ReturnType<typeof folder>>;

	beforeAll(async () => {
		server = await startTestS3({ cacheDir: SEAWEEDFS_CACHE });
		const bucket = 'versioned';
		await server.createBucket(bucket);
		const { endpoint, accessKeyId, secretAccessKey, region } = server.options;
		target = {
			endpoint: endpoint as string,
			accessKeyId: accessKeyId as string,
			secretAccessKey: secretAccessKey as string,
			region,
			bucket,
		};
		const enabled = await s3Request(
			target,
			'PUT',
			'',
			{ versioning: '' },
			new Blob([
				'<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>',
			]),
		);
		expect(enabled.status).toBe(200);
		client = new S3Client({ ...server.options, bucket });
	}, 120_000);
	afterAll(() => server.stop());

	beforeEach(async () => {
		tmp = await folder();
		await wipe();
	}, 60_000);

	// One bucket for the file: SeaweedFS runs out of volumes with one a spec,
	// and versions outlive a reset.
	async function wipe(): Promise<void> {
		const left: [string, string][] = [];
		const history = s3Repository({ client, history: target }).history;
		for await (const version of history?.list('') ?? []) {
			left.push([version.key, version.versionId]);
		}
		for (let i = 0; i < left.length; i += 32) {
			await Promise.all(
				left.slice(i, i + 32).map(async ([key, versionId]) => {
					const erased = await s3Request(target, 'DELETE', key, { versionId });
					expect(erased.status).toBe(204);
				}),
			);
		}
	}
	afterEach(() => tmp.remove());

	const appendOnly = (history = true): Repository =>
		s3Repository({
			client,
			prefix: 'nightly',
			appendOnly: true,
			...(history ? { history: target } : {}),
		});

	return {
		appendOnly,
		client: () => client,
		tmp: () => tmp.path,
		/** A bound backup, and what another one of the same keys needs. */
		async bind(
			repository: Repository,
			options: {
				signed?: boolean;
				with?: Keys;
				lease?: number;
				format?: 2;
			} = {},
		) {
			const keys = options.with ?? {
				age: await keyPair(),
				signing: options.signed ? generateSigningKeys() : undefined,
			};
			const backups = bindBackup(defineBackup({ name: 'app' }), {
				repositories: [repository],
				recipients: [keys.age.recipient],
				tmpDir: tmp.path,
				...(options.format ? { format: options.format } : {}),
				...(keys.signing ? { signing: { key: keys.signing.privateKey } } : {}),
				...(options.lease ? { lock: { lease: options.lease } } : {}),
			});
			return {
				backups,
				keys,
				identities: [keys.age.identity] as [string],
			};
		},
		/** The keys of the bucket a reader sees under `prefix`. */
		async current(prefix: string): Promise<string[]> {
			const found: string[] = [];
			for await (const key of s3Repository({ client }).list(prefix)) {
				found.push(key);
			}
			return found.sort();
		},
		/** Hides everything under one backup, as a holder of the right can. */
		async hide(id: string): Promise<void> {
			for (const key of await this.current(`nightly/app/${id}/`)) {
				await client.delete(key);
			}
		},
		/** Destroys the oldest version of a key, as a lifecycle rule does. */
		async erase(key: string): Promise<void> {
			const versions = [];
			const history = s3Repository({ client, history: target }).history;
			for await (const version of history?.list(key) ?? []) {
				if (version.key === key) versions.push(version);
			}
			const oldest = versions.at(-1);
			expect(oldest).toBeDefined();
			const erased = await s3Request(target, 'DELETE', key, {
				versionId: oldest?.versionId as string,
			});
			expect(erased.status).toBe(204);
		},
	};
}

export interface Keys {
	age: KeyPair;
	signing: SigningKeys | undefined;
}

/** `repository` as credentials with no delete right see it. */
export function noDelete(repository: Repository): Repository {
	return {
		...repository,
		delete: async () => {
			throw Object.assign(new Error('Access Denied.'), {
				code: 'AccessDenied',
			});
		},
	};
}
