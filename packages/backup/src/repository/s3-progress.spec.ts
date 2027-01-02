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
import { expectAborted } from '../../test/aborting';
import { folder, keyPair, memorySource } from '../../test/fixtures';
import { gatedS3, type Upload } from '../../test/gated-s3';
import { bindBackup } from '../backups/bind-backup';
import type { CreateProgress } from '../backups/progress';
import { defineBackup } from '../definition/define-backup';
import { s3Repository } from './s3';

const SEAWEEDFS_CACHE = new URL('../../../../.cache/seaweedfs', import.meta.url)
	.pathname;
const MiB = 1024 * 1024;

let server: TestS3;
let tmp: Awaited<ReturnType<typeof folder>>;
let front: ReturnType<typeof gatedS3>;
let before: (upload: Upload) => Promise<void>;

beforeAll(async () => {
	server = await startTestS3({ cacheDir: SEAWEEDFS_CACHE });
	await server.createBucket('backups');
}, 120_000);
afterAll(() => server.stop());
beforeEach(async () => {
	await server.reset('backups');
	tmp = await folder();
	before = async () => {};
	front = gatedS3(server, (upload) => before(upload));
});
afterEach(async () => {
	await front.stop();
	await tmp.remove();
});

/** Bytes zstd cannot shrink, so the object is as large as the entry. */
function noise(size: number): Uint8Array {
	const out = new Uint8Array(size);
	for (let at = 0; at < size; at += 65536) {
		crypto.getRandomValues(out.subarray(at, at + 65536));
	}
	return out;
}

async function bound(partSize?: number) {
	const client = new S3Client({
		...server.options,
		endpoint: front.endpoint,
		bucket: 'backups',
	});
	return bindBackup(defineBackup({ name: 'db' }), {
		repositories: [s3Repository({ client, ...(partSize ? { partSize } : {}) })],
		recipients: [(await keyPair()).recipient],
		tmpDir: tmp.path,
		lock: { lease: 5000 },
	});
}

const isData = (upload: Upload) => upload.path.endsWith('/0.age');

describe('s3Repository progress', () => {
	test('a single PUT advances before the store answers', async () => {
		const answer = Promise.withResolvers<void>();
		before = async (upload) => {
			if (isData(upload)) await answer.promise;
		};
		const seen: number[] = [];
		const backups = await bound();
		const call = backups.create(memorySource({ a: noise(8 * MiB) }), {
			onProgress: ({ uploaded }) => {
				seen.push(uploaded);
				// Nearly all of it is sent while the store still says nothing.
				if (uploaded > 7 * MiB) answer.resolve();
			},
		});
		const created = await call;
		expect(new Set(seen).size).toBeGreaterThan(8);
		expect(seen).toEqual([...seen].sort((a, b) => a - b));
		expect(seen.at(-1)).toBeGreaterThan(created.storedSize);
	}, 60_000);

	test('a multipart upload advances part by part', async () => {
		const answered: number[] = [];
		const seen: CreateProgress[] = [];
		before = async (upload) => {
			if (!upload.part) return;
			await Bun.sleep(50);
			answered.push(seen.at(-1)?.uploaded ?? 0);
		};
		const backups = await bound(16 * MiB);
		const size = 70 * MiB;
		await backups.create(memorySource({ a: noise(size) }), {
			onProgress: (progress) => seen.push({ ...progress }),
		});
		expect(seen.at(-1)?.read).toBe(size);
		// Each part was told before the next one was answered, and the short
		// last one not before the store had it.
		expect(answered.length).toBeGreaterThanOrEqual(5);
		expect(answered[1]).toBe(16 * MiB);
		expect(answered[2]).toBe(32 * MiB);
		expect(answered[4]).toBe(64 * MiB);
	}, 120_000);

	test('a hung PUT is cut by a stall timer, and the next backup runs', async () => {
		const release = Promise.withResolvers<void>();
		before = async (upload) => {
			if (isData(upload)) await release.promise;
		};
		const backups = await bound();
		const source = () => memorySource({ a: noise(2 * MiB) });
		const stalled = new AbortController();
		const reason = new Error('no progress for a second');
		const timer = setTimeout(() => stalled.abort(reason), 1000);
		await expectAborted(
			backups.create(source(), {
				signal: stalled.signal,
				onProgress: () => timer.refresh(),
			}),
			reason,
		);
		clearTimeout(timer);
		await Bun.sleep(50);
		expect(front.cut.some((path) => path.endsWith('/0.age'))).toBe(true);
		release.resolve();
		expect((await backups.list()).backups).toEqual([]);

		before = async () => {};
		const next = await backups.create(source());
		expect((await backups.list()).backups.map((b) => b.id)).toEqual([next.id]);
	}, 60_000);

	test('a hung part ends the call, and the next backup runs', async () => {
		const release = Promise.withResolvers<void>();
		before = async (upload) => {
			if (upload.part === '2') await release.promise;
		};
		const backups = await bound(16 * MiB);
		const stalled = new AbortController();
		const reason = new Error('no progress for a while');
		let timer: ReturnType<typeof setTimeout> | undefined;
		await expectAborted(
			backups.create(memorySource({ a: noise(70 * MiB) }), {
				signal: stalled.signal,
				onProgress: () => {
					clearTimeout(timer);
					timer = setTimeout(() => stalled.abort(reason), 2000);
				},
			}),
			reason,
		);
		expect((await backups.list()).backups).toEqual([]);

		before = async () => {};
		const next = await backups.create(memorySource({ a: 'text' }));
		expect((await backups.list()).backups.map((b) => b.id)).toEqual([next.id]);
		release.resolve();
		await Bun.sleep(500);
		expect((await backups.list()).backups.map((b) => b.id)).toEqual([next.id]);
	}, 120_000);
});
