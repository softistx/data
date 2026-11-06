import { describe, expect, test } from 'bun:test';
import { avatars, uploads, useS3 } from '../../../test/fixtures';
import { rejection } from '../../../test/rejection';
import { S3Error } from '../../errors/s3-error';
import { bindBucket } from '../bind-bucket';

// Against SeaweedFS: `put(params, stream, { size })` sends a stream as it is
// read, holds the declared size to the bytes sent, and leaves no object when
// it does not.
const servers = useS3();
const where = { folder: 'a', name: 'b' };

const streamOf = (chunks: Uint8Array[], onPull?: () => void) =>
	new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				onPull?.();
				const chunk = chunks.shift();
				if (chunk) controller.enqueue(chunk);
				else controller.close();
			},
		},
		{ highWaterMark: 0 },
	);
const chunk = (length: number, fill = 7) => new Uint8Array(length).fill(fill);

describe('a streamed put', () => {
	test('stores a ReadableStream and an AsyncIterable of the declared size', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		await bucket.put(where, streamOf([chunk(100), chunk(50, 9)]), {
			size: 150,
			type: 'application/octet-stream',
		});
		const stored = await bucket.bytes(where);
		expect(stored?.byteLength).toBe(150);
		expect(stored?.[0]).toBe(7);
		expect(stored?.[149]).toBe(9);

		async function* generate() {
			yield chunk(10);
			yield chunk(5);
		}
		await bucket.put(where, generate(), { size: 15, timeoutMs: 5000 });
		expect((await bucket.bytes(where))?.byteLength).toBe(15);
		await bucket.put(where, streamOf([]), { size: 0 });
		expect((await bucket.bytes(where))?.byteLength).toBe(0);
	});

	test('a stream shorter than size is refused with SIZE_MISMATCH and stores nothing', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		const error = await rejection(
			bucket.put(where, streamOf([chunk(100)]), { size: 150 }),
		);
		expect(error).toBeInstanceOf(S3Error);
		expect((error as S3Error).code).toBe('SIZE_MISMATCH');
		expect((error as S3Error).key).toBe('a/b');
		expect((error as S3Error).message).toContain('ended after 100 bytes');
		expect(await bucket.exists(where)).toBe(false);
	});

	test('a stream longer than size is refused, even by one byte, and stores nothing', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		for (const chunks of [
			[chunk(100), chunk(51)],
			[chunk(150), chunk(1)],
		]) {
			const error = await rejection(
				bucket.put(where, streamOf(chunks), { size: 150, timeoutMs: 5000 }),
			);
			expect((error as S3Error).code).toBe('SIZE_MISMATCH');
			expect((error as S3Error).message).toContain('more bytes than');
			expect(await bucket.exists(where)).toBe(false);
		}
	});

	test('a size over maxSize is refused before the stream is read', async () => {
		const bucket = bindBucket(avatars, servers.s3.options);
		let pulled = 0;
		const error = await rejection(
			bucket.put(
				{ userId: 'u1' },
				streamOf([chunk(2000)], () => pulled++),
				{
					size: 2000,
					type: 'image/png',
				},
			),
		);
		expect((error as S3Error).code).toBe('TOO_LARGE');
		expect(pulled).toBe(0);
		expect(await bucket.exists({ userId: 'u1' })).toBe(false);
	});

	test('a bucket with a maxSize takes a stream within it, size included', async () => {
		const bucket = bindBucket(avatars, servers.s3.options);
		await bucket.put({ userId: 'u1' }, streamOf([chunk(1024)]), {
			size: 1024,
			type: 'image/png',
		});
		expect((await bucket.bytes({ userId: 'u1' }))?.byteLength).toBe(1024);
	});

	test('a stalled stream is aborted with TIMEOUT and stores nothing', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		let cancelled = false;
		const stalled = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(chunk(10));
			},
			pull: () => new Promise(() => {}),
			cancel() {
				cancelled = true;
			},
		});
		const error = await rejection(
			bucket.put(where, stalled, { size: 100, timeoutMs: 300 }),
		);
		expect((error as S3Error).code).toBe('TIMEOUT');
		expect(cancelled).toBe(true);
		expect(await bucket.exists(where)).toBe(false);
	});

	test('a bad size, or a size on a body that knows its length, is WRONG_OPTION', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		for (const size of [-1, 1.5, Number.NaN, '3']) {
			const error = await rejection(
				bucket.put(where, streamOf([]), { size: size as number }),
			);
			expect((error as S3Error).code).toBe('WRONG_OPTION');
		}
		const onString = await rejection(bucket.put(where, 'abc', { size: 3 }));
		expect((onString as S3Error).code).toBe('WRONG_OPTION');
		async function* gen() {
			yield chunk(1);
		}
		const bare = await rejection(
			bucket.put(where, gen() as never, {} as never),
		);
		expect((bare as S3Error).code).toBe('WRONG_OPTION');
	});

	test('holds a large stream in bounded memory', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		const total = 192 * 1024 * 1024;
		const block = chunk(1024 * 1024);
		let given = 0;
		let peak = 0;
		const big = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (given >= total) return controller.close();
				given += block.byteLength;
				controller.enqueue(block);
				peak = Math.max(peak, process.memoryUsage().rss);
			},
		});
		Bun.gc(true);
		const before = process.memoryUsage().rss;
		await bucket.put(where, big, { size: total, timeoutMs: 120_000 });
		expect((await bucket.stat(where))?.size).toBe(total);
		expect(peak - before).toBeLessThan(96 * 1024 * 1024);
	}, 180_000);
});
