import { type Exchange, openExchange } from './exchange';
import { checkDelay, readOptions } from './options';
import { readPong, readVersion } from './reply';
import { scanBody } from './scan-body';
import { type FedSession, startSession } from './session';
import type { Scanner, ScannerOptions, ScanOptions } from './types';

/**
 * A client of one `clamd`. Nothing is connected until a call, and each call
 * takes a connection of its own.
 */
export function createScanner(options: ScannerOptions): Scanner {
	const settings = readOptions(options);

	const exchange = (call: ScanOptions): Promise<Exchange> =>
		openExchange({
			address: settings.address,
			connectTimeoutMs: settings.connectTimeoutMs,
			timeoutMs:
				call.timeoutMs === undefined
					? settings.timeoutMs
					: checkDelay(call.timeoutMs, 'timeoutMs'),
			signal: call.signal,
		});

	const open = async (call: ScanOptions = {}): Promise<FedSession> =>
		startSession(await exchange(call), settings.maxBytes);

	async function command<T>(
		name: 'PING' | 'VERSION',
		read: (reply: string) => T,
		call: ScanOptions = {},
	): Promise<T> {
		const one = await exchange(call);
		await one.send(Buffer.from(`z${name}\0`), true);
		await new Promise<void>((resolve) => one.onEnd(resolve));
		const { outcome } = one;
		if (!outcome || 'failure' in outcome) throw outcome?.failure;
		return read(outcome.reply);
	}

	return {
		open: async (call) => {
			const { write, end, abort } = await open(call);
			return { write, end, abort };
		},
		scan: (body, call) => scanBody(() => open(call), body),
		ping: (call) => command('PING', readPong, call),
		version: (call) => command('VERSION', readVersion, call),
	};
}
