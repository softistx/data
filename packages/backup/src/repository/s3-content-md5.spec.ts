import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { join } from 'node:path';
import { startTestS3, type TestS3 } from '@softistx/s3/testing';
import { S3Client } from 'bun';
import { bytes, folder, keyPair, memorySource } from '../../test/fixtures';
import { md5RequiredS3 } from '../../test/md5-required-s3';
import { rejection } from '../../test/rejection';
import { noDelete } from '../../test/versioned-s3';
import { bindBackup } from '../backups/bind-backup';
import { defineBackup } from '../definition/define-backup';
import { checkS3Bucket } from './check/check-s3-bucket';
import { s3Repository } from './s3';

/** The repository's `.cache/seaweedfs`, which `scripts/seaweedfs.ts` fills. */
const SEAWEEDFS_CACHE = new URL('../../../../.cache/seaweedfs', import.meta.url)
	.pathname;

let server: TestS3;
let front: ReturnType<typeof md5RequiredS3>;
let client: S3Client;
let tmp: Awaited<ReturnType<typeof folder>>;

beforeAll(async () => {
	server = await startTestS3({ cacheDir: SEAWEEDFS_CACHE });
	await server.createBucket('retained');
	front = md5RequiredS3(server);
	client = new S3Client({
		...server.options,
		endpoint: front.endpoint,
		bucket: 'retained',
	});
}, 120_000);
afterAll(async () => {
	await front.stop();
	await server.stop();
});
beforeEach(async () => {
	await server.reset('retained');
	front.puts.length = 0;
	tmp = await folder();
});
afterEach(() => tmp.remove());

async function fileOf(content: Uint8Array | string): Promise<string> {
	const path = join(tmp.path, crypto.randomUUID());
	await Bun.write(path, content);
	return path;
}

const text = async (key: string): Promise<string> => client.file(key).text();

describe('a bucket that wants Content-MD5 on a PUT', () => {
	test('takes a put, with the type its key asks for, an empty one too', async () => {
		const repository = s3Repository({ client });
		await repository.put('app/1/manifest.json', await fileOf('{}'));
		await repository.put('app/1/0.age', await fileOf(''));
		expect(await text('app/1/manifest.json')).toBe('{}');
		expect(await text('app/1/0.age')).toBe('');
		expect(front.puts.map((put) => put.type)).toEqual([
			'application/json;charset=utf-8',
			'application/vnd.age',
		]);
	});

	test('takes a lock overwritten as expired, where it may not be deleted', async () => {
		const keys = await keyPair();
		const repository = noDelete(s3Repository({ client, appendOnly: true }));
		const backups = bindBackup(defineBackup({ name: 'app' }), {
			repositories: [repository],
			recipients: [keys.recipient],
			tmpDir: tmp.path,
		});
		await backups.create(memorySource({ a: 'one' }));
		await backups.create(memorySource({ a: 'two' }));
		const locks: string[] = [];
		for await (const key of repository.list('app/locks/')) locks.push(key);
		expect(locks).toHaveLength(2);
		for (const lock of locks) {
			expect(JSON.parse(await text(lock)).expiresAt).toBe(
				new Date(0).toISOString(),
			);
		}
	});

	test('takes an object over 64 MiB and under partSize, in parts', async () => {
		const repository = s3Repository({ client, partSize: 128 * 1024 * 1024 });
		const content = bytes(65 * 1024 * 1024 + 7);
		await repository.put('big/0.age', await fileOf(content));
		expect((await client.file('big/0.age').stat()).etag).toMatch(/-2"$/);
		expect(Bun.hash(await client.file('big/0.age').bytes())).toBe(
			Bun.hash(content),
		);
	}, 120_000);

	test("takes checkS3Bucket's probe", async () => {
		const found = await checkS3Bucket({
			endpoint: front.endpoint,
			region: server.region,
			accessKeyId: server.accessKeyId,
			secretAccessKey: server.secretAccessKey,
			bucket: 'retained',
		});
		expect(found).toMatchObject({ status: 'checked', write: 'ok' });
	});
});

/** `what` as a log would print it, with everything it holds. */
const printed = (what: unknown): string =>
	Bun.inspect(what, { depth: 10 }) + JSON.stringify(what);

function expectNoRequestIn(error: unknown): void {
	for (const secret of ['X-Amz-', server.accessKeyId, 'http://']) {
		expect(printed(error)).not.toContain(secret);
	}
}

describe('a put that fails', () => {
	const clientAt = (endpoint: string): S3Client =>
		new S3Client({ ...server.options, endpoint, bucket: 'retained' });

	test("carries the store's code, and no URL nor signature", async () => {
		const refusing = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			fetch: () =>
				new Response('<Error><Code>AccessDenied</Code></Error>', {
					status: 403,
				}),
		});
		const repository = s3Repository({
			client: clientAt(`http://127.0.0.1:${refusing.port}`),
		});
		const error = await rejection(repository.put('a', await fileOf('x')));
		await refusing.stop(true);
		expect(error).toMatchObject({
			message: 's3 repository: a put was refused: 403 AccessDenied',
			code: 'AccessDenied',
		});
		expectNoRequestIn(error);
	});

	test('with no store to reach, carries a code and no URL', async () => {
		const repository = s3Repository({
			client: clientAt('http://127.0.0.1:1'),
		});
		const error = await rejection(repository.put('a', await fileOf('x')));
		expect(error).toMatchObject({ code: 'ConnectionRefused' });
		expectNoRequestIn(error);
	});

	test('aborted while unanswered, rejects with the reason and is deleted', async () => {
		const controller = new AbortController();
		const reason = new Error('stop');
		const deleted = Promise.withResolvers<string>();
		const silent = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			fetch(request) {
				if (request.method === 'DELETE') {
					deleted.resolve(new URL(request.url).pathname);
					return new Response(null, { status: 204 });
				}
				controller.abort(reason);
				return new Promise<Response>(() => {});
			},
		});
		const repository = s3Repository({
			client: clientAt(`http://127.0.0.1:${silent.port}`),
		});
		const file = await fileOf('x');
		const error = await rejection(
			repository.put('a', file, { signal: controller.signal }),
		);
		expect(error).toBe(reason);
		expect(await deleted.promise).toBe('/retained/a');
		await silent.stop(true);
	});
});
