import { describe, expect, test } from 'bun:test';
import { rejection } from '../test/rejection';
import { openSession } from './connection/client';
import { postgresTarget } from './index';

const connection = {
	host: '127.0.0.1',
	user: 'u',
	password: 'p',
	database: 'd',
	tls: false as const,
};

describe('abort', () => {
	test('while connecting is ABORTED', async () => {
		// It accepts and never answers, so the connection is never made.
		const silent = Bun.listen({
			hostname: '127.0.0.1',
			port: 0,
			socket: { data() {} },
		});
		try {
			const at = { ...connection, port: silent.port };
			const signal = AbortSignal.timeout(200);
			const error = await rejection(openSession(at, 'where', signal));
			expect(error).toMatchObject({ code: 'ABORTED' });
		} finally {
			silent.stop(true);
		}
	}, 5_000);

	test('a write already aborted cancels its stream', async () => {
		let cancelled = false;
		const stream = new ReadableStream<Uint8Array>({
			cancel() {
				cancelled = true;
			},
		});
		const target = postgresTarget({ connection });
		const signal = AbortSignal.abort();
		const error = await rejection(target.write('database', stream, { signal }));
		expect(error).toMatchObject({ code: 'ABORTED' });
		expect(cancelled).toBe(true);
	});
});
