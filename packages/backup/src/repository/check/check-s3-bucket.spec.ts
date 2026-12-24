import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { startTestS3, type TestS3 } from '@softistx/s3/testing';
import { rejection } from '../../../test/rejection';
import { type S3Target, s3Request } from '../s3-request';
import { checkS3Bucket } from './check-s3-bucket';

const SEAWEEDFS_CACHE = new URL(
	'../../../../../.cache/seaweedfs',
	import.meta.url,
).pathname;

let server: TestS3;

const targetOf = (bucket: string): S3Target => ({
	endpoint: server.endpoint,
	region: server.region,
	accessKeyId: server.accessKeyId,
	secretAccessKey: server.secretAccessKey,
	bucket,
});

async function configure(
	bucket: string,
	setting: 'versioning' | 'object-lock',
	body: string,
): Promise<void> {
	const set = await s3Request(
		targetOf(bucket),
		'PUT',
		'',
		{ [setting]: '' },
		new Blob([body]),
	);
	expect(set.status).toBe(200);
}

const VERSIONING =
	'<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>';
const RETENTION =
	'<ObjectLockConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><ObjectLockEnabled>Enabled</ObjectLockEnabled><Rule><DefaultRetention><Mode>COMPLIANCE</Mode><Days>1</Days></DefaultRetention></Rule></ObjectLockConfiguration>';

/** The keys a plain listing of the bucket still shows. */
async function visible(bucket: string): Promise<string> {
	const listing = await s3Request(targetOf(bucket), 'GET', '', {
		'list-type': '2',
	});
	return [...(await listing.text()).matchAll(/<Key>([^<]*)<\/Key>/g)]
		.map((found) => found[1])
		.join(' ');
}

beforeAll(async () => {
	server = await startTestS3({ cacheDir: SEAWEEDFS_CACHE });
	await server.createBucket('plain');
	await server.createBucket('versioned');
	await server.createBucket('locked');
	await configure('versioned', 'versioning', VERSIONING);
	await configure('locked', 'versioning', VERSIONING);
	await configure('locked', 'object-lock', RETENTION);
}, 120_000);
afterAll(() => server.stop());

const working = { write: 'ok', read: 'ok', list: 'ok', remove: 'ok' } as const;

describe('checkS3Bucket', () => {
	test('a bucket without versioning is off, and no version is tried', async () => {
		expect(await checkS3Bucket(targetOf('plain'))).toEqual({
			status: 'checked',
			...working,
			versioning: 'off',
			retention: { state: 'off' },
			deleteVersion: 'not-tried',
		});
	});

	test('a versioned bucket without Object Lock lets the version go', async () => {
		expect(await checkS3Bucket(targetOf('versioned'))).toEqual({
			status: 'checked',
			...working,
			versioning: 'on',
			retention: { state: 'off' },
			deleteVersion: 'allowed',
		});
	});

	test('a default retention is reported, and keeps the version', async () => {
		const result = await checkS3Bucket(targetOf('locked'));
		expect(result).toMatchObject({
			status: 'checked',
			...working,
			versioning: 'on',
			retention: {
				state: 'on',
				mode: 'compliance',
				duration: { unit: 'days', count: 1 },
			},
		});
		expect(result).toMatchObject({ deleteVersion: 'denied' });
	});

	test('the object goes under the prefix, and is left hidden', async () => {
		await checkS3Bucket(targetOf('versioned'), { prefix: 'nightly/eu' });
		expect(await visible('versioned')).toBe('');
		const versions = await s3Request(targetOf('locked'), 'GET', '', {
			versions: '',
		});
		expect(await versions.text()).toContain('<Key>.bucket-check</Key>');
		expect(await visible('locked')).toBe('');
	});

	test.each([
		['an unknown access key', { accessKeyId: 'nobody' }],
		['a wrong secret', { secretAccessKey: 'wrong' }],
	])('%s is a wrong key', async (_, wrong) => {
		expect(await checkS3Bucket({ ...targetOf('plain'), ...wrong })).toEqual({
			status: 'wrong-key',
		});
	});

	test('a missing bucket is told apart, and not created', async () => {
		const missing = { status: 'no-bucket' } as const;
		expect(await checkS3Bucket(targetOf('absent'))).toEqual(missing);
		expect(await checkS3Bucket(targetOf('absent'))).toEqual(missing);
	});

	test('an endpoint nothing answers at is unreachable', async () => {
		const closed = Bun.serve({ port: 0, fetch: () => new Response() });
		const endpoint = `http://127.0.0.1:${closed.port}`;
		await closed.stop(true);
		expect(await checkS3Bucket({ ...targetOf('plain'), endpoint })).toEqual({
			status: 'unreachable',
		});
	});

	test('ends on its signal while the store does not answer', async () => {
		const silent = Bun.serve({
			port: 0,
			fetch: () => new Promise<Response>(() => {}),
		});
		const endpoint = `http://127.0.0.1:${silent.port}`;
		const reason = new Error('stop');
		const controller = new AbortController();
		const held = rejection(
			checkS3Bucket(
				{ ...targetOf('plain'), endpoint },
				{ signal: controller.signal },
			),
		);
		controller.abort(reason);
		expect(await held).toBe(reason);
		await silent.stop(true);
	});

	test.each([
		['a prefix that climbs out', { prefix: '../x' }, {}],
		['an endpoint with a path', {}, { endpoint: 'https://example.com/s3' }],
	])('%s is a TypeError', async (_, options, wrong) => {
		const target = { ...targetOf('plain'), ...wrong };
		expect(await rejection(checkS3Bucket(target, options))).toBeInstanceOf(
			TypeError,
		);
	});
});
