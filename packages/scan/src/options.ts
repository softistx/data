import type { ScannerOptions } from './types';

/** Where `clamd` listens, as `Bun.connect` takes it. */
export type Address = { hostname: string; port: number } | { unix: string };

export interface Settings {
	readonly address: Address;
	readonly connectTimeoutMs: number;
	readonly timeoutMs: number;
	readonly maxBytes: number;
}

/** The longest delay a timer holds; above it, one fires at once. */
const LONGEST_DELAY = 2_147_483_647;

export function checkDelay(value: number, key: string): number {
	if (!Number.isInteger(value) || value < 1 || value > LONGEST_DELAY) {
		throw new TypeError(
			`${key} must be a whole number of milliseconds between 1 and ${LONGEST_DELAY}`,
		);
	}
	return value;
}

function text(value: unknown, key: string): string {
	if (typeof value !== 'string' || value === '') {
		throw new TypeError(`createScanner: ${key} must be a non-empty string`);
	}
	return value;
}

function address({ host, port, path }: ScannerOptions): Address {
	if (path !== undefined) {
		if (host !== undefined || port !== undefined) {
			throw new TypeError(
				'createScanner: path replaces host and port; give one or the other',
			);
		}
		return { unix: text(path, 'path') };
	}
	const chosen = port ?? 3310;
	if (!Number.isInteger(chosen) || chosen < 1 || chosen > 65_535) {
		throw new TypeError(
			'createScanner: port must be a whole number between 1 and 65535',
		);
	}
	return { hostname: text(host, 'host'), port: chosen };
}

export function readOptions(options: ScannerOptions): Settings {
	const { maxBytes } = options;
	if (
		maxBytes !== undefined &&
		(!Number.isSafeInteger(maxBytes) || maxBytes < 1)
	) {
		throw new TypeError(
			'createScanner: maxBytes must be a whole number of bytes above zero',
		);
	}
	return {
		address: address(options),
		connectTimeoutMs: checkDelay(
			options.connectTimeoutMs ?? 5000,
			'createScanner: connectTimeoutMs',
		),
		timeoutMs: checkDelay(
			options.timeoutMs ?? 120_000,
			'createScanner: timeoutMs',
		),
		maxBytes: maxBytes ?? Number.POSITIVE_INFINITY,
	};
}
