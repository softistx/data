import { describe, expect, spyOn, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeClamd } from '../test/clamd';
import { rejection } from '../test/rejection';
import { servers } from '../test/scanners';
import { createScanner, ScanFailure, type ScannerOptions } from '.';

const scanning = servers();
const bytes = new TextEncoder().encode('hello');

describe('a verdict', () => {
	const replies = [
		['stream: OK', { status: 'clean' }],
		[
			'stream: Win.Test.EICAR_HDB-1 FOUND',
			{ status: 'infected', signature: 'Win.Test.EICAR_HDB-1' },
		],
		[
			'stream: Heuristics.Encrypted.Zip FOUND',
			{ status: 'unscannable', reason: 'encrypted' },
		],
		[
			'stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND',
			{ status: 'unscannable', reason: 'limits' },
		],
		[
			'stream: Heuristics.Phishing.Email FOUND',
			{ status: 'infected', signature: 'Heuristics.Phishing.Email' },
		],
		[
			'INSTREAM size limit exceeded. ERROR',
			{ status: 'unscannable', reason: 'too-large' },
		],
	] as const;
	for (const [reply, verdict] of replies) {
		test(reply, async () => {
			const { scanner } = await scanning({ reply });
			expect(await scanner.scan(bytes)).toEqual(verdict);
		});
	}
});

describe('what is sent', () => {
	test('zINSTREAM, then the body in frames of 64 KiB at most', async () => {
		const { server, scanner } = await scanning();
		const body = new Uint8Array(150 * 1024).map((_, i) => i % 251);
		await scanner.scan(body);
		const [one] = server.received;
		expect(one?.command).toBe('zINSTREAM');
		expect(one?.frames).toEqual([65_536, 65_536, 22_528]);
		expect(Buffer.concat(one?.body ?? []).equals(body)).toBe(true);
	});

	test('a Blob, an ArrayBuffer and a stream carry the same bytes', async () => {
		const { server, scanner } = await scanning();
		await scanner.scan(new Blob(['hello']));
		await scanner.scan(bytes.slice().buffer);
		await scanner.scan(new Blob(['hel', 'lo']).stream());
		expect(
			server.received.map((r) => Buffer.concat(r.body).toString()),
		).toEqual(['hello', 'hello', 'hello']);
	});

	test('an empty body is a scan, and an empty chunk is not its end', async () => {
		const { server, scanner } = await scanning();
		expect(await scanner.scan(new Uint8Array(0))).toEqual({ status: 'clean' });
		const session = await scanner.open();
		await session.write(new Uint8Array(0));
		await session.write(bytes);
		await session.end();
		expect(server.received[1]?.frames).toEqual([5]);
	});

	test('a buffer reused by the caller does not change what was written', async () => {
		const { server, scanner } = await scanning();
		const session = await scanner.open();
		const buffer = new Uint8Array(32 * 1024);
		for (let i = 1; i <= 64; i++) {
			buffer.fill(i);
			await session.write(buffer);
		}
		await session.end();
		const body = Buffer.concat(server.received[0]?.body ?? []);
		for (let i = 0; i < 64; i++) expect(body[i * buffer.length]).toBe(i + 1);
	});

	test('writes that are not awaited keep their order', async () => {
		const { server, scanner } = await scanning();
		const session = await scanner.open();
		const writes = [1, 2, 3].map((n) =>
			session.write(new Uint8Array(200 * 1024).fill(n)),
		);
		await Promise.all([...writes, session.end()]);
		const body = Buffer.concat(server.received[0]?.body ?? []);
		expect([body[0], body[200 * 1024], body[400 * 1024]]).toEqual([1, 2, 3]);
	});
});

describe('a reply before the end of the body', () => {
	const tooLarge = { status: 'unscannable', reason: 'too-large' } as const;
	const behaviour = {
		reply: 'INSTREAM size limit exceeded. ERROR',
		replyAfter: 100_000,
	};

	test('is the verdict, though the server has closed', async () => {
		const { scanner } = await scanning(behaviour);
		const body = new Uint8Array(32 * 1024 * 1024);
		for (let i = 0; i < 10; i++) {
			expect(await scanner.scan(body)).toEqual(tooLarge);
		}
	});

	test('lets further writes resolve without sending', async () => {
		const { scanner } = await scanning(behaviour);
		const session = await scanner.open();
		const chunk = new Uint8Array(1024 * 1024);
		for (let i = 0; i < 64; i++) await session.write(chunk);
		expect(await session.end()).toEqual(tooLarge);
		session.abort();
		expect(await session.end()).toEqual(tooLarge);
	});

	test('cancels a source that would never end', async () => {
		const { scanner } = await scanning({
			reply: 'stream: Some.Signature FOUND',
			replyAfter: 1,
		});
		let cancelled = false;
		const source = new ReadableStream<Uint8Array>({
			start: (controller) => controller.enqueue(bytes),
			cancel: () => {
				cancelled = true;
			},
		});
		expect(await scanner.scan(source)).toEqual({
			status: 'infected',
			signature: 'Some.Signature',
		});
		expect(cancelled).toBe(true);
	});

	test('is not believed when it says clean', async () => {
		const { scanner } = await scanning({ reply: 'stream: OK', replyAfter: 1 });
		const source = new ReadableStream<Uint8Array>({
			start: (controller) => controller.enqueue(bytes),
		});
		expect(await rejection(scanner.scan(source))).toMatchObject({
			code: 'PROTOCOL',
		});
	});
});

describe('maxBytes', () => {
	test('a body as long as it is scanned, a longer one is too large', async () => {
		const { scanner } = await scanning(undefined, { maxBytes: 5 });
		expect(await scanner.scan(bytes)).toEqual({ status: 'clean' });
		const session = await scanner.open();
		await session.write(bytes);
		await session.write(bytes);
		await session.write(bytes);
		expect(await session.end()).toEqual({
			status: 'unscannable',
			reason: 'too-large',
		});
	});
});

describe('no verdict is a ScanFailure', () => {
	const cases = [
		['a close with no reply', { closeAfter: 0 }],
		['a reply cut before its end', { reply: undefined, closeAfter: 1 }],
		['an unknown reply', { reply: 'stream: MAYBE' }],
		['an error reply', { reply: 'stream: Some failure. ERROR' }],
		['an endless reply', { reply: 'x'.repeat(10_000) }],
	] as const;
	for (const [name, behaviour] of cases) {
		test(name, async () => {
			const { scanner } = await scanning(behaviour);
			const error = await rejection(scanner.scan(bytes));
			expect(error).toBeInstanceOf(ScanFailure);
			expect(error).toMatchObject({ code: 'PROTOCOL' });
		});
	}

	test('UNREACHABLE when nothing listens, and the source is cancelled', async () => {
		const server = await fakeClamd();
		await server.stop();
		const scanner = createScanner({ host: '127.0.0.1', port: server.port });
		let cancelled = false;
		const source = new ReadableStream({
			cancel: () => {
				cancelled = true;
			},
		});
		for (const call of [scanner.scan(source), scanner.ping(), scanner.open()]) {
			expect(await rejection(call)).toMatchObject({ code: 'UNREACHABLE' });
		}
		expect(cancelled).toBe(true);
	});

	test('UNREACHABLE when connecting takes longer than connectTimeoutMs', async () => {
		const connecting = spyOn(Bun, 'connect').mockImplementation(
			() => new Promise(() => {}),
		);
		try {
			const scanner = createScanner({ host: 'h', connectTimeoutMs: 50 });
			expect(await rejection(scanner.ping())).toMatchObject({
				code: 'UNREACHABLE',
				message: 'could not connect to clamd in 50ms',
			});
		} finally {
			connecting.mockRestore();
		}
	});

	test('TIMEOUT when no reply comes, and the socket is closed', async () => {
		const { server, scanner } = await scanning({}, { timeoutMs: 100 });
		expect(await rejection(scanner.scan(bytes))).toMatchObject({
			code: 'TIMEOUT',
		});
		await server.received[0]?.closed;
	});

	test("a call's timeoutMs replaces the scanner's", async () => {
		const { scanner } = await scanning({});
		expect(
			await rejection(scanner.scan(bytes, { timeoutMs: 100 })),
		).toMatchObject({ code: 'TIMEOUT' });
	});

	test('TIMEOUT while a write waits on a server that reads nothing', async () => {
		const { scanner } = await scanning({ stall: true }, { timeoutMs: 500 });
		expect(
			await rejection(scanner.scan(new Uint8Array(64 * 1024 * 1024))),
		).toMatchObject({ code: 'TIMEOUT' });
	});

	test('PROTOCOL when the server dies while a write waits', async () => {
		const { server, scanner } = await scanning({ stall: true });
		const scan = rejection(scanner.scan(new Uint8Array(64 * 1024 * 1024)));
		await Bun.sleep(200);
		for (const socket of server.sockets) socket.destroy();
		expect(await scan).toMatchObject({ code: 'PROTOCOL' });
	});

	test('TIMEOUT while the source gives nothing', async () => {
		const { scanner } = await scanning(undefined, { timeoutMs: 100 });
		let cancelled = false;
		const source = new ReadableStream<Uint8Array>({
			cancel: () => {
				cancelled = true;
			},
		});
		expect(await rejection(scanner.scan(source))).toMatchObject({
			code: 'TIMEOUT',
		});
		expect(cancelled).toBe(true);
	});
});

describe('abort', () => {
	test('a signal already aborted connects to nothing', async () => {
		const { server, scanner } = await scanning();
		const error = await rejection(
			scanner.scan(bytes, { signal: AbortSignal.abort('gone') }),
		);
		expect(error).toMatchObject({ code: 'ABORTED', cause: 'gone' });
		expect(server.received).toHaveLength(0);
	});

	test('a signal aborted during the scan ends it', async () => {
		const { server, scanner } = await scanning({});
		const controller = new AbortController();
		const scan = rejection(scanner.scan(bytes, { signal: controller.signal }));
		await Bun.sleep(50);
		controller.abort();
		expect(await scan).toMatchObject({ code: 'ABORTED' });
		await server.received[0]?.closed;
	});

	test('a session: twice is once, and write and end then refuse', async () => {
		const { server, scanner } = await scanning();
		const session = await scanner.open();
		session.abort();
		session.abort();
		expect(await rejection(session.write(bytes))).toMatchObject({
			code: 'ABORTED',
		});
		expect(await rejection(session.end())).toMatchObject({ code: 'ABORTED' });
		await server.received[0]?.closed;
	});

	test('the listener on the signal is taken back', async () => {
		const { scanner } = await scanning();
		const { signal } = new AbortController();
		let listening = 0;
		const add = signal.addEventListener.bind(signal);
		const remove = signal.removeEventListener.bind(signal);
		signal.addEventListener = (...args: Parameters<typeof add>) => {
			listening++;
			add(...args);
		};
		signal.removeEventListener = (...args: Parameters<typeof remove>) => {
			listening--;
			remove(...args);
		};
		await scanner.scan(bytes, { signal });
		await scanner.ping({ signal }).catch(() => {});
		expect(listening).toBe(0);
	});
});

describe('the source', () => {
	test("its error reaches the caller as it is, and the scan's socket closes", async () => {
		const { server, scanner } = await scanning();
		const broken = new Error('the disk is gone');
		const source = new ReadableStream<Uint8Array>({
			pull: (controller) => controller.error(broken),
		});
		expect(await rejection(scanner.scan(source))).toBe(broken);
		await server.received[0]?.closed;
	});

	test('a string is not a body', async () => {
		const { scanner } = await scanning();
		const error = await rejection(scanner.scan('hello' as never));
		expect(error).toBeInstanceOf(TypeError);
	});

	test('write after end is refused', async () => {
		const { scanner } = await scanning();
		const session = await scanner.open();
		await session.end();
		expect(await rejection(session.write(bytes))).toMatchObject({
			message: 'write after end',
		});
	});
});

describe('ping and version', () => {
	test('PONG', async () => {
		const { server, scanner } = await scanning({ reply: 'PONG' });
		await scanner.ping();
		expect(server.received[0]?.command).toBe('zPING');
	});

	test('a version with its database', async () => {
		const { scanner } = await scanning({
			reply: 'ClamAV 1.5.5/27890/Wed Dec 30 08:00:00 2026',
		});
		expect(await scanner.version()).toEqual({
			engine: '1.5.5',
			signatures: 27_890,
			signatureDate: 'Wed Dec 30 08:00:00 2026',
		});
	});

	test('a version with no database', async () => {
		const { scanner } = await scanning({ reply: 'ClamAV 1.5.5' });
		expect(await scanner.version()).toEqual({ engine: '1.5.5' });
	});

	test('anything else is PROTOCOL', async () => {
		const { scanner } = await scanning({ reply: 'nope' });
		for (const call of [scanner.ping(), scanner.version()]) {
			expect(await rejection(call)).toMatchObject({ code: 'PROTOCOL' });
		}
	});
});

describe('where clamd listens', () => {
	test('a Unix socket', async () => {
		const path = join(tmpdir(), `scan-${process.pid}.sock`);
		const server = await fakeClamd({ reply: 'PONG' }, { path });
		try {
			await createScanner({ path }).ping();
		} finally {
			await server.stop();
		}
	});

	test('IPv6', async () => {
		const server = await fakeClamd({ reply: 'PONG' }, { host: '::1' });
		try {
			await createScanner({ host: '::1', port: server.port }).ping();
		} finally {
			await server.stop();
		}
	});
});

describe('options are checked at creation', () => {
	const refused: [ScannerOptions, string][] = [
		[{}, 'host'],
		[{ host: '' }, 'host'],
		[{ host: 'h', port: 0 }, 'port'],
		[{ host: 'h', port: 65_536 }, 'port'],
		[{ path: '' }, 'path'],
		[{ path: '/tmp/c.sock', host: 'h' }, 'path'],
		[{ host: 'h', connectTimeoutMs: 0 }, 'connectTimeoutMs'],
		[{ host: 'h', timeoutMs: Number.POSITIVE_INFINITY }, 'timeoutMs'],
		[{ host: 'h', maxBytes: 1.5 }, 'maxBytes'],
	];
	for (const [options, key] of refused) {
		test(`${JSON.stringify(options)} names ${key}`, () => {
			expect(() => createScanner(options)).toThrow(`createScanner: ${key}`);
		});
	}

	test("a call's timeoutMs too", async () => {
		const scanner = createScanner({ host: 'h' });
		expect(await rejection(scanner.ping({ timeoutMs: -1 }))).toBeInstanceOf(
			TypeError,
		);
	});
});
