import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { avatars, useS3 } from '../../../test/fixtures';
import { rejection, rejectionMessage } from '../../../test/rejection';
import { S3Error } from '../../errors/s3-error';
import { bindBucket } from '../bind-bucket';

const servers = useS3();
const key = { userId: 'slice1' };
const gone = { userId: 'nobody' };
const body = Uint8Array.from({ length: 100 }, (_, index) => index);

const drain = async (stream: ReadableStream<Uint8Array> | undefined) =>
	new Uint8Array(await new Response(stream).arrayBuffer());

const listeners: { stop(force?: boolean): void }[] = [];
afterEach(() => {
	for (const listener of listeners.splice(0)) listener.stop(true);
});

const bounds = [
	['without a deadline', undefined],
	['under a deadline', { timeoutMs: 5000 }],
] as const;

for (const [name, limit] of bounds) {
	describe(`slice ${name}`, () => {
		const bucket = () => bindBucket(avatars, servers.s3.options);
		beforeEach(() => bucket().put(key, body, { type: 'image/png' }));

		test('streams exactly bytes [start, end)', async () => {
			const part = await bucket().slice(key, { start: 10, end: 20 }, limit);
			expect(await drain(part)).toEqual(body.slice(10, 20));
		});

		test('an empty range is an empty stream', async () => {
			const part = await bucket().slice(key, { start: 5, end: 5 }, limit);
			expect((await drain(part)).length).toBe(0);
		});

		test('an end past the object is cut at the object', async () => {
			const part = await bucket().slice(key, { start: 90, end: 500 }, limit);
			expect(await drain(part)).toEqual(body.slice(90));
		});

		test('a start at or past the object is an empty stream', async () => {
			for (const start of [100, 250]) {
				const part = await bucket().slice(key, { start, end: 300 }, limit);
				expect((await drain(part)).length).toBe(0);
			}
		});

		test('an object that is not there is undefined', async () => {
			expect(
				await bucket().slice(gone, { start: 0, end: 10 }, limit),
			).toBeUndefined();
		});

		test('a bad range is a WRONG_OPTION before anything is sent', async () => {
			for (const range of [
				{ start: -1, end: 5 },
				{ start: 5, end: 4 },
				{ start: 0.5, end: 4 },
				{ start: 0, end: Number.NaN },
			]) {
				const error = await rejection(bucket().slice(key, range, limit));
				expect(error).toBeInstanceOf(S3Error);
				expect((error as S3Error).code).toBe('WRONG_OPTION');
			}
		});
	});
}

describe('slice deadline', () => {
	test('a stalled service rejects with TIMEOUT', async () => {
		const listener = Bun.listen({
			hostname: '127.0.0.1',
			port: 0,
			socket: { data() {} },
		});
		listeners.push(listener);
		const bucket = bindBucket(avatars, {
			endpoint: `http://127.0.0.1:${listener.port}`,
			accessKeyId: 'k',
			secretAccessKey: 's',
			region: 'us-east-1',
			virtualHostedStyle: false,
			retry: 0,
		});
		expect(
			await rejectionMessage(
				bucket.slice(key, { start: 0, end: 10 }, { timeoutMs: 150 }),
			),
		).toBe('slice on "avatars": no answer in 150ms');
	});

	test('the bucket default applies', async () => {
		const listener = Bun.listen({
			hostname: '127.0.0.1',
			port: 0,
			socket: { data() {} },
		});
		listeners.push(listener);
		const bucket = bindBucket(avatars, {
			endpoint: `http://127.0.0.1:${listener.port}`,
			accessKeyId: 'k',
			secretAccessKey: 's',
			region: 'us-east-1',
			virtualHostedStyle: false,
			retry: 0,
			timeoutMs: 150,
		});
		expect(
			await rejectionMessage(bucket.slice(key, { start: 0, end: 10 })),
		).toBe('slice on "avatars": no answer in 150ms');
	});
});
