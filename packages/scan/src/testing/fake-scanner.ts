/** A `Scanner` with no server: it answers what the test says, and records. */
import { ScanFailure, type ScanFailureCode } from '../errors/scan-failure';
import { scanBody } from '../scan-body';
import type { FedSession } from '../session';
import type { Scanner, ScannerVersion, ScanOptions, Verdict } from '../types';

export type FakeOutcome =
	{ readonly verdict: Verdict } | { readonly failure: ScanFailureCode };

export interface RecordedScan {
	/** Everything written to the scan, in order. */
	readonly bytes: Uint8Array;
	readonly state: 'open' | 'ended' | 'aborted';
}

export type FakeScannerOptions =
	| { readonly verdict?: Verdict | undefined }
	/** The scanner is down: every scan and command fails with this code. */
	| { readonly failure: ScanFailureCode }
	/** One outcome per scan, in order, or worked out from its number. */
	| {
			readonly script:
				| readonly FakeOutcome[]
				| ((index: number) => FakeOutcome);
	  };

export interface FakeScanner extends Scanner {
	/** One entry per scan or session that was opened. */
	readonly scans: readonly RecordedScan[];
}

const VERSION: ScannerVersion = {
	engine: '0.0.0',
	signatures: 1,
	signatureDate: 'Thu Jan  1 00:00:00 1970',
};

function outcomeOf(options: FakeScannerOptions, index: number): FakeOutcome {
	if ('failure' in options) return { failure: options.failure };
	if ('script' in options) {
		const { script } = options;
		const next = typeof script === 'function' ? script(index) : script[index];
		if (!next) {
			throw new Error(
				`fakeScanner: the script has no scan number ${index + 1}`,
			);
		}
		return next;
	}
	return { verdict: options.verdict ?? { status: 'clean' } };
}

const fail = (code: ScanFailureCode) =>
	new ScanFailure(code, `fakeScanner: ${code}`);

export function fakeScanner(options: FakeScannerOptions = {}): FakeScanner {
	const scans: RecordedScan[] = [];

	async function open(call: ScanOptions = {}): Promise<FedSession> {
		if (call.signal?.aborted) throw fail('ABORTED');
		const outcome = outcomeOf(options, scans.length);
		const chunks: Uint8Array[] = [];
		let state: RecordedScan['state'] = 'open';
		scans.push({
			get bytes() {
				return new Uint8Array(Buffer.concat(chunks));
			},
			get state() {
				return state;
			},
		});
		if ('failure' in outcome && outcome.failure === 'UNREACHABLE') {
			state = 'aborted';
			throw fail('UNREACHABLE');
		}
		const listeners = new Set<() => void>();
		const abort = () => {
			if (state !== 'open') return;
			state = 'aborted';
			call.signal?.removeEventListener('abort', abort);
			for (const listener of listeners) listener();
		};
		call.signal?.addEventListener('abort', abort, { once: true });
		return {
			get settled() {
				return state === 'aborted';
			},
			onSettled(listener) {
				if (state === 'aborted') listener();
				else listeners.add(listener);
				return () => listeners.delete(listener);
			},
			async write(chunk) {
				if (state === 'aborted') throw fail('ABORTED');
				if (state === 'ended') throw new Error('write after end');
				chunks.push(chunk.slice());
			},
			async end() {
				if (state === 'aborted') throw fail('ABORTED');
				state = 'ended';
				call.signal?.removeEventListener('abort', abort);
				if ('failure' in outcome) throw fail(outcome.failure);
				return outcome.verdict;
			},
			abort,
		};
	}

	const down = () => {
		if ('failure' in options) throw fail(options.failure);
	};

	return {
		scans,
		open,
		scan: (body, call) => scanBody(() => open(call), body),
		async ping() {
			down();
		},
		async version() {
			down();
			return VERSION;
		},
	};
}
