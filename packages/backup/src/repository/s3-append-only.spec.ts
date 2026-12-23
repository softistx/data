import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { startTestS3, type TestS3 } from '@softistx/s3/testing';
import { S3Client } from 'bun';
import {
	bytes,
	folder,
	keyPair,
	memorySource,
	memoryTarget,
} from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import { bindBackup } from '../backups/bind-backup';
import { generateSigningKeys } from '../crypto/signing';
import { defineBackup } from '../definition/define-backup';
import { s3Repository } from './s3';
import { type S3Target, s3Request } from './s3-request';
import type { Repository } from './types';

/** The repository's `.cache/seaweedfs`, which `scripts/seaweedfs.ts` fills. */
const SEAWEEDFS_CACHE = new URL('../../../../.cache/seaweedfs', import.meta.url)
	.pathname;

let server: TestS3;
let target: S3Target;
let client: S3Client;
let tmp: Awaited<ReturnType<typeof folder>>;
let buckets = 0;

beforeAll(async () => {
	server = await startTestS3({ cacheDir: SEAWEEDFS_CACHE });
}, 120_000);
afterAll(() => server.stop());

// A versioned bucket of its own for each spec: versions outlive a reset.
beforeEach(async () => {
	const bucket = `versioned-${++buckets}`;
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
	tmp = await folder();
});
afterEach(() => tmp.remove());

/** `repository` as credentials with no delete right see it. */
function noDelete(repository: Repository): Repository {
	return {
		...repository,
		delete: async () => {
			throw Object.assign(new Error('Access Denied.'), {
				code: 'AccessDenied',
			});
		},
	};
}

const appendOnly = (history = true): Repository =>
	s3Repository({
		client,
		prefix: 'nightly',
		appendOnly: true,
		...(history ? { history: target } : {}),
	});

async function bind(repository: Repository, signed = false) {
	const keys = await keyPair();
	const signing = signed ? generateSigningKeys() : undefined;
	const backups = bindBackup(defineBackup({ name: 'app' }), {
		repositories: [repository],
		recipients: [keys.recipient],
		tmpDir: tmp.path,
		...(signing ? { signing: { key: signing.privateKey } } : {}),
	});
	return { backups, identities: [keys.identity] as [string] };
}

async function current(prefix: string): Promise<string[]> {
	const found: string[] = [];
	for await (const key of s3Repository({ client }).list(prefix)) {
		found.push(key);
	}
	return found.sort();
}

describe('an append-only repository with no delete right', () => {
	test('creates one backup after another', async () => {
		const { backups } = await bind(noDelete(appendOnly()));
		await backups.create(memorySource({ a: 'one' }));
		await backups.create(memorySource({ a: 'two' }));
		expect((await backups.list()).backups).toHaveLength(2);
		// The locks stay, expired, for a holder of the right to hide.
		expect(await current('nightly/app/locks/')).toHaveLength(2);
	});

	test('without appendOnly, its lock holds the next create off', async () => {
		const { backups } = await bind(
			noDelete(s3Repository({ client, prefix: 'nightly' })),
		);
		await backups.create(memorySource({ a: 'one' }));
		const error = await rejection(backups.create(memorySource({ a: 'two' })));
		expect(error).toMatchObject({ code: 'NOT_STORED' });
	});

	test('a refused create does not hold the next one off', async () => {
		const repository = noDelete(appendOnly());
		const { backups } = await bind(repository);
		const results = await Promise.allSettled([
			backups.create(memorySource({ a: 'one' })),
			backups.create(memorySource({ a: 'two' })),
		]);
		expect(results.some((r) => r.status === 'rejected')).toBe(true);
		await backups.create(memorySource({ a: 'three' }));
	});

	test('prune fails, and removes nothing', async () => {
		const { backups } = await bind(noDelete(appendOnly()));
		const first = await backups.create(memorySource({ a: 'one' }));
		await backups.create(memorySource({ a: 'two' }));
		const error = await rejection(backups.prune({ keep: { last: 1 } }));
		expect(error).toMatchObject({ code: 'AccessDenied' });
		expect((await backups.list()).backups.map((b) => b.id)).toContain(first.id);
	});
});

describe('a backup removed from a versioned bucket', () => {
	async function pruned(signed = false) {
		const bound = await bind(appendOnly(), signed);
		const old = await bound.backups.create(
			memorySource({ 'a.txt': 'alpha', 'b.bin': bytes(200_000) }),
		);
		const kept = await bound.backups.create(memorySource({ c: 'gamma' }));
		await bound.backups.prune({ keep: { last: 1 } });
		return { ...bound, old: old.id, kept: kept.id };
	}

	test('is gone from list, verify and restore', async () => {
		const { backups, identities, old, kept } = await pruned();
		expect((await backups.list()).backups.map((b) => b.id)).toEqual([kept]);
		expect(await rejection(backups.verify(old))).toMatchObject({
			code: 'NOT_FOUND',
		});
		expect(
			await rejection(backups.restore(old, memoryTarget(), { identities })),
		).toMatchObject({ code: 'NOT_FOUND' });
	});

	test('is listed as hidden, and brought back without a delete right', async () => {
		const { backups, identities, old, kept } = await pruned(true);
		const hidden = await backups.listHidden();
		expect(hidden.backups.map((b) => b.id)).toEqual([old]);
		expect(hidden.backups[0]?.kind).toBe('full');
		expect(hidden.unreadable).toEqual([]);

		expect(await backups.unhide(old)).toEqual({
			id: old,
			repository: 's3',
			restored: [old],
		});
		expect((await backups.list()).backups.map((b) => b.id)).toEqual([
			old,
			kept,
		]);
		const target = memoryTarget();
		await backups.restore(old, target, { identities });
		expect(new TextDecoder().decode(target.written.get('a.txt'))).toBe('alpha');
		expect(target.written.get('b.bin')).toEqual(bytes(200_000));
		expect((await backups.listHidden()).backups).toEqual([]);
		expect((await backups.unhide(old)).restored).toEqual([]);
	});

	test('comes back as first written, over what was written on it since', async () => {
		const { backups, identities, kept } = await pruned();
		await client.write(`nightly/app/${kept}/0.age`, 'not what was there');
		expect(await rejection(backups.verify(kept))).toMatchObject({
			code: 'INTEGRITY',
		});
		expect((await backups.unhide(kept)).restored).toEqual([kept]);
		await backups.verify(kept, { identities });
	});

	test('an id that never was is NOT_FOUND', async () => {
		const { backups, old } = await pruned();
		const never = `${old.slice(0, -1)}${old.endsWith('a') ? 'b' : 'a'}`;
		expect(await rejection(backups.unhide(never))).toMatchObject({
			code: 'NOT_FOUND',
		});
	});

	test('a repository without history cannot say what is hidden', async () => {
		const { backups } = await bind(appendOnly(false));
		expect(await rejection(backups.listHidden())).toBeInstanceOf(TypeError);
	});
});

describe('version history', () => {
	test('pages through more than one page, newest first per key', async () => {
		const history = appendOnly().history;
		const repository = appendOnly();
		const file = `${tmp.path}/x`;
		await Bun.write(file, 'x');
		for (let i = 0; i < 1001; i++) await repository.put('many/k', file);
		await repository.delete('many/k');
		const versions = [];
		for await (const v of history?.list('many/') ?? []) versions.push(v);
		expect(versions).toHaveLength(1002);
		expect(versions.filter((v) => v.latest)).toMatchObject([{ hidden: true }]);
	}, 60_000);
});
