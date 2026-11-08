import { describe, expect, test } from 'bun:test';
import { retryOnBusyPort } from './busy-port';

/** A start that fails with each message in turn, then succeeds. */
function starts(...failures: unknown[]) {
	const calls = { count: 0 };
	const start = async () => {
		const failure = failures[calls.count];
		calls.count += 1;
		if (failure !== undefined) throw failure;
		return 'started';
	};
	return { calls, start };
}

describe('retryOnBusyPort', () => {
	test('returns the first start that works, without waiting', async () => {
		const { calls, start } = starts();
		expect(await retryOnBusyPort(start)).toBe('started');
		expect(calls.count).toBe(1);
	});

	test.each([
		['redis-memory-server', 'Port 63174 already in use'],
		['mongodb-memory-server', 'Port "63174" already in use'],
		['a system error', 'listen EADDRINUSE: address already in use :::63174'],
	])('starts again after %s reports a busy port', async (_who, message) => {
		const { calls, start } = starts(new Error(message), new Error(message));
		expect(await retryOnBusyPort(start, { delayMs: 1 })).toBe('started');
		expect(calls.count).toBe(3);
	});

	test('rethrows any other error at once', async () => {
		const boom = new Error('spawn redis-server ENOENT');
		const { calls, start } = starts(boom);
		await expect(retryOnBusyPort(start, { delayMs: 1 })).rejects.toBe(boom);
		expect(calls.count).toBe(1);
	});

	test('rethrows the last busy-port error once the attempts are spent', async () => {
		const busy = new Error('Port 1 already in use');
		const { calls, start } = starts(busy, busy, busy);
		await expect(
			retryOnBusyPort(start, { attempts: 3, delayMs: 1 }),
		).rejects.toBe(busy);
		expect(calls.count).toBe(3);
	});

	test('waits a little longer after each failed attempt', async () => {
		const busy = new Error('Port 1 already in use');
		const { start } = starts(busy, busy);
		const before = performance.now();
		await retryOnBusyPort(start, { delayMs: 20 });
		// 20 ms, then 40 ms.
		expect(performance.now() - before).toBeGreaterThanOrEqual(55);
	});

	test('names a non-Error rejection by its text', async () => {
		const { calls, start } = starts('Port 1 already in use');
		expect(await retryOnBusyPort(start, { delayMs: 1 })).toBe('started');
		expect(calls.count).toBe(2);
	});
});
