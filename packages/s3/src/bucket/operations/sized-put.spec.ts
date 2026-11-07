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

	test('an extra chunk that arrives late is still refused, and the last chunk is never sent', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		for (const timeoutMs of [undefined, 5000]) {
			async function* late() {
				yield chunk(100);
				await Bun.sleep(50);
				yield chunk(1);
			}
			const error = await rejection(
				bucket.put(where, late(), { size: 100, timeoutMs }),
			);
			expect((error as S3Error).code).toBe('SIZE_MISMATCH');
			expect(await bucket.exists(where)).toBe(false);
		}
	});

	test('a source that fails part-way is SOURCE_FAILED with its error as cause, and stores nothing', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		const disconnect = new Error('client went away');
		async function* broken() {
			yield chunk(40);
			throw disconnect;
		}
		const error = await rejection(bucket.put(where, broken(), { size: 100 }));
		expect(error).toBeInstanceOf(S3Error);
		expect((error as S3Error).code).toBe('SOURCE_FAILED');
		expect((error as S3Error).cause).toBe(disconnect);
		expect((error as S3Error).message).toContain('after 40 bytes');
		expect(await bucket.exists(where)).toBe(false);
	});

	test('a chunk that is not bytes is SOURCE_FAILED and stores nothing', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		async function* words() {
			yield chunk(4);
			yield 'text' as unknown as Uint8Array;
		}
		const error = await rejection(bucket.put(where, words(), { size: 8 }));
		expect((error as S3Error).code).toBe('SOURCE_FAILED');
		expect(await bucket.exists(where)).toBe(false);
	});

	test('a chunk that is a view but not a Uint8Array is SOURCE_FAILED', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		for (const odd of [new DataView(new ArrayBuffer(4)), new Float32Array(1)]) {
			async function* views() {
				yield odd as unknown as Uint8Array;
			}
			const error = await rejection(bucket.put(where, views(), { size: 4 }));
			expect((error as S3Error).code).toBe('SOURCE_FAILED');
		}
		expect(await bucket.exists(where)).toBe(false);
	});

	test('a locked stream or an iterable that throws is SOURCE_FAILED, not a TypeError', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		const locked = streamOf([chunk(4)]);
		locked.getReader();
		const first = await rejection(bucket.put(where, locked, { size: 4 }));
		expect((first as S3Error).code).toBe('SOURCE_FAILED');
		const broken = {
			[Symbol.asyncIterator]() {
				throw new Error('no iterator');
			},
		};
		const second = await rejection(bucket.put(where, broken, { size: 4 }));
		expect((second as S3Error).code).toBe('SOURCE_FAILED');
		expect((second as S3Error).cause).toBeInstanceOf(Error);
		expect(await bucket.exists(where)).toBe(false);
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

	test('an endpoint that never connects ends inside the deadline, though the source was never pulled', async () => {
		// Non-routable: where the connection hangs, `fetch` never asks for a
		// chunk and only the deadline ends the call. A network that refuses the
		// address at once (some CI runners) gives ConnectionClosed instead: the
		// call must still end inside the deadline, never hang.
		const bucket = bindBucket(uploads, {
			...servers.s3.options,
			endpoint: 'http://10.255.255.1:81',
		});
		let pulled = 0;
		const started = performance.now();
		const error = await rejection(
			bucket.put(
				where,
				streamOf([chunk(5)], () => pulled++),
				{
					size: 5,
					timeoutMs: 500,
				},
			),
		);
		const { code, message } = error as S3Error;
		expect(['TIMEOUT', 'ConnectionClosed']).toContain(code);
		if (code === 'TIMEOUT') expect(message).toContain('nothing moved in 500ms');
		expect(performance.now() - started).toBeLessThan(3000);
		expect(pulled).toBe(0);
	});

	test('timeoutMs is an idle deadline: a slow stream that keeps moving is not cut', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		async function* slow() {
			for (let i = 0; i < 8; i++) {
				await Bun.sleep(100);
				yield chunk(10, i);
			}
		}
		const started = performance.now();
		await bucket.put(where, slow(), { size: 80, timeoutMs: 400 });
		expect(performance.now() - started).toBeGreaterThan(700);
		expect((await bucket.bytes(where))?.byteLength).toBe(80);
	});

	test("the bucket's default timeoutMs does not apply to a streamed put, a call's own does", async () => {
		const bucket = bindBucket(uploads, {
			...servers.s3.options,
			timeoutMs: 150,
		});
		async function* slow() {
			for (let i = 0; i < 4; i++) {
				await Bun.sleep(100);
				yield chunk(10, i);
			}
		}
		await bucket.put(where, slow(), { size: 40, timeoutMs: 1000 });
		await bucket.put(where, slow(), { size: 40 });
		expect((await bucket.bytes(where))?.byteLength).toBe(40);
		const stalled = new ReadableStream<Uint8Array>({
			pull: () => new Promise(() => {}),
		});
		const error = await rejection(
			bucket.put(where, stalled, { size: 40, timeoutMs: 200 }),
		);
		expect((error as S3Error).code).toBe('TIMEOUT');
	});

	test('a bad size, or a size on a body that knows its length, is WRONG_OPTION', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		for (const size of [-1, 1.5, Number.NaN, '3']) {
			const error = await rejection(
				// @ts-expect-error `size` can arrive off a request, not a number
				bucket.put(where, streamOf([]), { size }),
			);
			expect((error as S3Error).code).toBe('WRONG_OPTION');
		}
		const onString = await rejection(
			// @ts-expect-error a string knows its own length
			bucket.put(where, 'abc', { size: 3 }),
		);
		expect((onString as S3Error).code).toBe('WRONG_OPTION');
		async function* gen() {
			yield chunk(1);
		}
		// @ts-expect-error an AsyncIterable needs its size
		const bare = await rejection(bucket.put(where, gen()));
		expect((bare as S3Error).code).toBe('WRONG_OPTION');
	});

	test('holds a large stream in bounded memory, and stores every byte', async () => {
		const bucket = bindBucket(uploads, servers.s3.options);
		const blocks = 128;
		const block = 1024 * 1024;
		const total = blocks * block;
		let given = 0;
		let peak = 0;
		// Block i is filled with i % 251, so a misplaced or lost block shows.
		const big = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (given >= blocks) return controller.close();
				controller.enqueue(chunk(block, given % 251));
				given += 1;
				peak = Math.max(peak, process.memoryUsage().rss);
			},
		});
		Bun.gc(true);
		const before = process.memoryUsage().rss;
		await bucket.put(where, big, { size: total, timeoutMs: 120_000 });
		expect((await bucket.stat(where))?.size).toBe(total);
		expect(peak - before).toBeLessThan(64 * 1024 * 1024);
		for (const at of [0, 1, 77, 127]) {
			const part = await bucket.slice(where, {
				start: at * block + 5,
				end: at * block + 9,
			});
			expect([...(await new Response(part).bytes())]).toEqual(
				Array(4).fill(at % 251),
			);
		}
	}, 180_000);
});
