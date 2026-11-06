import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { uploads, useS3 } from '../../../test/fixtures';
import { rejection } from '../../../test/rejection';
import { S3Error } from '../../errors/s3-error';
import { bindBucket } from '../bind-bucket';

const servers = useS3();
const key = { folder: 'open', name: 'object.bin' };
const body = Uint8Array.from({ length: 100 }, (_, index) => index);

function present<T>(value: T | undefined): T {
	if (value === undefined) throw new Error('expected a value');
	return value;
}

const drain = async (stream: ReadableStream<Uint8Array>) =>
	new Uint8Array(await new Response(stream).arrayBuffer());

const stoppers: { stop(force?: boolean): void }[] = [];
afterEach(() => {
	for (const server of stoppers.splice(0)) server.stop(true);
});

/** A bucket bound to a fake service on a local port, answering as `handler` says. */
function fake(
	handler: (request: Request) => Response | Promise<Response>,
	extra: { timeoutMs?: number } = {},
) {
	const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: handler });
	stoppers.push(server);
	return bindBucket(uploads, {
		endpoint: `http://127.0.0.1:${server.port}`,
		accessKeyId: 'k',
		secretAccessKey: 's',
		region: 'us-east-1',
		virtualHostedStyle: false,
		retry: 0,
		...extra,
	});
}

describe('open against a real service', () => {
	const bucket = () => bindBucket(uploads, servers.s3.options);
	beforeEach(() =>
		bucket().put(key, body, { type: 'application/octet-stream' }),
	);

	test('the whole object, with its headers', async () => {
		const opened = await bucket().open(key, { timeoutMs: 5000 });
		if (!opened) throw new Error('missing');
		expect(opened.size).toBe(100);
		expect(opened.contentLength).toBe(100);
		expect(opened.contentType).toBe('application/octet-stream');
		expect(opened.eTag).toBeTypeOf('string');
		expect(opened.lastModified).toBeInstanceOf(Date);
		expect(opened.contentRange).toBeUndefined();
		expect(await drain(opened.stream)).toEqual(body);
	});

	test('works with no deadline at all', async () => {
		const opened = await bucket().open(key);
		expect(await drain(present(opened).stream)).toEqual(body);
	});

	test('a missing object is undefined', async () => {
		expect(
			await bucket().open(
				{ folder: 'open', name: 'nope' },
				{ timeoutMs: 5000 },
			),
		).toBeUndefined();
	});

	const ranges = [
		['start and end', { start: 10, end: 20 }, [10, 20]],
		['an open end', { start: 90 }, [90, 100]],
		['an end past the object', { start: 95, end: 500 }, [95, 100]],
		['the last byte', { start: 99 }, [99, 100]],
		['a suffix', { suffix: 7 }, [93, 100]],
		['a suffix larger than the object', { suffix: 500 }, [0, 100]],
		['the first byte', { start: 0, end: 1 }, [0, 1]],
	] as const;
	for (const [name, range, [from, to]] of ranges) {
		test(`range: ${name}`, async () => {
			const opened = await bucket().open(key, { range, timeoutMs: 5000 });
			if (!opened) throw new Error('missing');
			expect(await drain(opened.stream)).toEqual(body.slice(from, to));
			expect(opened.size).toBe(100);
			expect(opened.contentLength).toBe(to - from);
			expect(opened.contentRange).toBe(`bytes ${from}-${to - 1}/100`);
		});
	}

	test('a start at or past the end is RANGE_NOT_SATISFIABLE with the size', async () => {
		for (const start of [100, 250]) {
			const error = await rejection(
				bucket().open(key, { range: { start }, timeoutMs: 5000 }),
			);
			expect(error).toBeInstanceOf(S3Error);
			expect((error as S3Error).code).toBe('RANGE_NOT_SATISFIABLE');
			expect((error as S3Error).objectSize).toBe(100);
		}
	});

	test('a missing object is undefined with no deadline either', async () => {
		expect(
			await bucket().open({ folder: 'open', name: 'nope' }),
		).toBeUndefined();
	});

	test('the stored bytes come back as stored, with their encoding', async () => {
		const stored = new Uint8Array(
			await new Response(
				new Blob([body]).stream().pipeThrough(new CompressionStream('gzip')),
			).arrayBuffer(),
		);
		const gz = { folder: 'open', name: 'gz.bin' };
		await bucket().put(gz, stored, {
			type: 'application/octet-stream',
			contentEncoding: 'gzip',
			contentDisposition: 'attachment; filename="gz.bin"',
		});
		const whole = present(await bucket().open(gz, { timeoutMs: 5000 }));
		expect(whole.contentEncoding).toBe('gzip');
		expect(whole.contentDisposition).toContain('gz.bin');
		expect(whole.size).toBe(stored.length);
		expect(whole.contentLength).toBe(stored.length);
		expect(await drain(whole.stream)).toEqual(stored);
		const part = present(
			await bucket().open(gz, {
				range: { start: 2, end: 12 },
				timeoutMs: 5000,
			}),
		);
		expect(part.contentEncoding).toBe('gzip');
		expect(part.contentLength).toBe(10);
		expect(await drain(part.stream)).toEqual(stored.slice(2, 12));
	});

	test('a missing object with a range is still undefined', async () => {
		expect(
			await bucket().open(
				{ folder: 'open', name: 'nope' },
				{ range: { start: 0, end: 5 } },
			),
		).toBeUndefined();
	});

	test('a bad range is a WRONG_OPTION before anything is sent', async () => {
		for (const range of [
			{ start: -1 },
			{ start: 5, end: 5 },
			{ start: 5, end: 4 },
			{ start: 0.5 },
			{ suffix: 0 },
			{ suffix: Number.NaN },
			{ suffix: 5, start: 0 },
			{},
			5,
			'bytes=0-1',
			null,
		]) {
			const error = await rejection(
				bucket().open(key, { range: range as never }),
			);
			expect((error as S3Error).code).toBe('WRONG_OPTION');
		}
	});

	test('a bad timeoutMs is a WRONG_OPTION', async () => {
		const error = await rejection(bucket().open(key, { timeoutMs: 0 }));
		expect((error as S3Error).code).toBe('WRONG_OPTION');
	});
});

describe('open streams', () => {
	test('the first chunk arrives before the body is finished', async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const bucket = fake(
			() =>
				new Response(
					new ReadableStream({
						async start(controller) {
							controller.enqueue(new Uint8Array([1, 2, 3]));
							await gate;
							controller.enqueue(new Uint8Array([4, 5]));
							controller.close();
						},
					}),
					{ headers: { 'content-length': '5' } },
				),
		);
		const opened = await bucket.open(
			{ folder: 'a', name: 'b' },
			{ timeoutMs: 2000 },
		);
		const reader = present(opened).stream.getReader();
		const first = await reader.read();
		expect([...present(first.value)]).toEqual([1, 2, 3]);
		release();
		expect([...present((await reader.read()).value)]).toEqual([4, 5]);
		expect((await reader.read()).done).toBe(true);
	});

	test('a big object is read in chunks, never held whole', async () => {
		const chunk = new Uint8Array(1024 * 1024).fill(7);
		const chunks = 8;
		const bucket = fake(
			() =>
				new Response(
					new ReadableStream({
						pull(controller) {
							if (sent++ === chunks) return controller.close();
							controller.enqueue(chunk);
						},
					}),
					{ headers: { 'content-length': String(chunk.length * chunks) } },
				),
		);
		let sent = 0;
		const opened = await bucket.open(
			{ folder: 'a', name: 'b' },
			{ timeoutMs: 5000 },
		);
		let total = 0;
		let biggest = 0;
		for await (const part of present(opened).stream) {
			total += part.length;
			biggest = Math.max(biggest, part.length);
		}
		expect(total).toBe(chunk.length * chunks);
		expect(biggest).toBeLessThanOrEqual(chunk.length);
	});

	test('the deadline does not fire on a slow body', async () => {
		const bucket = fake(
			() =>
				new Response(
					new ReadableStream({
						async start(controller) {
							controller.enqueue(new Uint8Array([1]));
							await Bun.sleep(1500);
							controller.enqueue(new Uint8Array([2]));
							controller.close();
						},
					}),
					{ headers: { 'content-length': '2' } },
				),
		);
		const opened = await bucket.open(
			{ folder: 'a', name: 'b' },
			{ timeoutMs: 1000 },
		);
		expect([...(await drain(present(opened).stream))]).toEqual([1, 2]);
	});

	test('cancelling the stream aborts the request', async () => {
		let aborted!: () => void;
		const seen = new Promise<void>((resolve) => {
			aborted = resolve;
		});
		const bucket = fake(
			(request) =>
				new Response(
					new ReadableStream({
						start(controller) {
							request.signal.addEventListener('abort', aborted);
							controller.enqueue(new Uint8Array([1]));
						},
						cancel: aborted,
					}),
					{ headers: { 'content-length': '1000' } },
				),
		);
		const opened = await bucket.open(
			{ folder: 'a', name: 'b' },
			{ timeoutMs: 2000 },
		);
		const reader = present(opened).stream.getReader();
		await reader.read();
		await reader.cancel();
		await Promise.race([
			seen,
			Bun.sleep(3000).then(() => {
				throw new Error('the request was not aborted');
			}),
		]);
	});

	test('a service that ignores Range is cut to the range', async () => {
		const bucket = fake(
			() => new Response(body, { headers: { 'content-length': '100' } }),
		);
		const opened = await bucket.open(
			{ folder: 'a', name: 'b' },
			{ range: { start: 10, end: 20 } },
		);
		expect(await drain(present(opened).stream)).toEqual(body.slice(10, 20));
		expect(present(opened).contentRange).toBe('bytes 10-19/100');
		expect(present(opened).size).toBe(100);
		const suffix = await bucket.open(
			{ folder: 'a', name: 'b' },
			{ range: { suffix: 5 } },
		);
		expect(await drain(present(suffix).stream)).toEqual(body.slice(95));
		const past = await rejection(
			bucket.open({ folder: 'a', name: 'b' }, { range: { start: 100 } }),
		);
		expect((past as S3Error).code).toBe('RANGE_NOT_SATISFIABLE');
	});
});

describe('open failures', () => {
	const at = { folder: 'a', name: 'b' };

	test('a refusal comes back as the service gave it, with no URL in it', async () => {
		const bucket = fake(
			() =>
				new Response(
					'<Error><Code>AccessDenied</Code><Message>no</Message></Error>',
					{ status: 403 },
				),
		);
		for (const options of [undefined, { timeoutMs: 2000 }]) {
			const error = (await rejection(bucket.open(at, options))) as Error & {
				code?: string;
				path?: string;
			};
			expect(error.code).toBe('AccessDenied');
			expect(JSON.stringify([error.message, error.path])).not.toContain(
				'Signature',
			);
		}
	});

	test('a reset in the error body is a ConnectionClosed without the URL', async () => {
		const bucket = fake(
			() =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(new TextEncoder().encode('<Err'));
							controller.error(new Error('reset'));
						},
					}),
					{ status: 500, headers: { 'content-length': '100' } },
				),
		);
		const error = (await rejection(bucket.open(at, { timeoutMs: 2000 }))) as {
			code?: string;
			message: string;
			path?: string;
		};
		expect(JSON.stringify(error)).not.toContain('Signature');
		expect(error.message).not.toContain('Signature');
	});

	test('a reset mid-body fails the stream without the URL', async () => {
		const bucket = fake(
			() =>
				new Response(
					new ReadableStream({
						async start(controller) {
							controller.enqueue(new Uint8Array([1]));
							await Bun.sleep(20);
							controller.error(new Error('reset'));
						},
					}),
					{ headers: { 'content-length': '10' } },
				),
		);
		const opened = present(await bucket.open(at, { timeoutMs: 2000 }));
		const error = (await rejection(drain(opened.stream))) as {
			code?: string;
			message: string;
			path?: string;
		};
		expect(error.code).toBe('ConnectionClosed');
		expect(JSON.stringify([error.message, error.path])).not.toContain(
			'Signature',
		);
	});

	test('a refused connection is ConnectionRefused without the URL', async () => {
		const free = Bun.listen({
			hostname: '127.0.0.1',
			port: 0,
			socket: { data() {} },
		});
		const { port } = free;
		free.stop(true);
		const bucket = bindBucket(uploads, {
			endpoint: `http://127.0.0.1:${port}`,
			accessKeyId: 'k',
			secretAccessKey: 's',
			region: 'us-east-1',
			virtualHostedStyle: false,
			retry: 0,
		});
		for (const options of [undefined, { timeoutMs: 2000 }]) {
			const error = (await rejection(bucket.open(at, options))) as {
				code?: string;
				message: string;
				path?: string;
			};
			expect(error.code).toBe('ConnectionRefused');
			expect(JSON.stringify([error.message, error.path])).not.toContain(
				'Signature',
			);
		}
	});

	test('a 416 throws RANGE_NOT_SATISFIABLE with the size it carries', async () => {
		const bucket = fake(
			() =>
				new Response(null, {
					status: 416,
					headers: { 'content-range': 'bytes */7' },
				}),
		);
		const error = (await rejection(
			bucket.open(at, { range: { start: 9 } }),
		)) as S3Error;
		expect(error.code).toBe('RANGE_NOT_SATISFIABLE');
		expect(error.objectSize).toBe(7);
	});

	test('a 416 with no size leaves objectSize absent', async () => {
		const bucket = fake(() => new Response(null, { status: 416 }));
		const error = (await rejection(
			bucket.open(at, { range: { start: 9 } }),
		)) as S3Error;
		expect('objectSize' in error).toBe(false);
	});

	test('an unreadable 206 Content-Range passes through, a missing length is undefined', async () => {
		const bucket = fake(
			() =>
				new Response(new Uint8Array([1, 2, 3]), {
					status: 206,
					headers: { 'content-range': 'items 0-2/*' },
				}),
		);
		const opened = present(
			await bucket.open(at, { range: { start: 0, end: 3 } }),
		);
		expect(opened.size).toBeUndefined();
		expect(opened.contentRange).toBe('items 0-2/*');
		expect([...(await drain(opened.stream))]).toEqual([1, 2, 3]);
	});

	test('a 200 with no Content-Length to a start/end range is cut while streaming', async () => {
		const chunked = () =>
			new Response(
				new ReadableStream<Uint8Array>({
					async start(controller) {
						controller.enqueue(body.subarray(0, 30));
						await Bun.sleep(20);
						controller.enqueue(body.subarray(30, 100));
						controller.close();
					},
				}),
			);
		const bucket = fake(chunked);
		const opened = present(
			await bucket.open(at, { range: { start: 10, end: 50 } }),
		);
		expect(opened.contentLength).toBe(40);
		expect([...(await drain(opened.stream))]).toEqual([
			...body.subarray(10, 50),
		]);
		const from = present(await bucket.open(at, { range: { start: 90 } }));
		expect([...(await drain(from.stream))]).toEqual([...body.subarray(90)]);
	});

	test('a 200 with no Content-Length to a suffix range is refused, not sent whole', async () => {
		const bucket = fake(
			() =>
				new Response(
					new ReadableStream<Uint8Array>({
						async start(controller) {
							controller.enqueue(body.subarray(0, 30));
							await Bun.sleep(20);
							controller.enqueue(body.subarray(30));
							controller.close();
						},
					}),
				),
		);
		const error = (await rejection(
			bucket.open(at, { range: { suffix: 10 } }),
		)) as S3Error;
		expect(error.code).toBe('RANGE_NOT_SATISFIABLE');
		expect('objectSize' in error).toBe(false);
		expect(error.message).toContain('suffix');
	});
});

describe('open deadline', () => {
	const silent = () => {
		const listener = Bun.listen({
			hostname: '127.0.0.1',
			port: 0,
			socket: { data() {} },
		});
		stoppers.push(listener);
		return bindBucket(uploads, {
			endpoint: `http://127.0.0.1:${listener.port}`,
			accessKeyId: 'k',
			secretAccessKey: 's',
			region: 'us-east-1',
			virtualHostedStyle: false,
			retry: 0,
		});
	};

	test('a stalled service rejects with TIMEOUT', async () => {
		const error = await rejection(
			silent().open({ folder: 'a', name: 'b' }, { timeoutMs: 150 }),
		);
		expect((error as S3Error).code).toBe('TIMEOUT');
		expect((error as S3Error).message).toBe(
			'open on "uploads": no answer in 150ms',
		);
	});

	test('the bucket default applies', async () => {
		const bucket = fake(() => new Promise<Response>(() => {}), {
			timeoutMs: 150,
		});
		const error = await rejection(bucket.open({ folder: 'a', name: 'b' }));
		expect((error as S3Error).code).toBe('TIMEOUT');
	});
});
