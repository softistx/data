/** One `zINSTREAM` scan over an exchange, fed chunk by chunk. */

import { ScanFailure } from './errors/scan-failure';
import { aborted, type Exchange } from './exchange';
import { END_OF_BODY, frames, INSTREAM } from './frames';
import { readVerdict } from './reply';
import type { ScanSession, Verdict } from './types';

/** A session that also says when nothing more has to be fed to it. */
export interface FedSession extends ScanSession {
	/** Calls `listener` once a verdict or a failure is in; returns how to stop. */
	onSettled(listener: () => void): () => void;
	readonly settled: boolean;
}

export async function startSession(
	exchange: Exchange,
	maxBytes: number,
): Promise<FedSession> {
	await exchange.send(INSTREAM);
	let size = 0;
	/** Set when the client's own limit answers instead of the server. */
	let refused: Verdict | undefined;
	let ending: Promise<Verdict> | undefined;
	let queue: Promise<unknown> = Promise.resolve();

	/** After what is already on its way, so that frames never interleave. */
	const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
		const next = queue.then(task);
		queue = next.catch(() => {});
		return next;
	};

	function verdict(): Verdict {
		if (refused) return refused;
		const outcome = exchange.outcome;
		if (!outcome) throw new Error('no outcome yet');
		if ('failure' in outcome) throw outcome.failure;
		const read = readVerdict(outcome.reply);
		if (read.status === 'clean' && outcome.early) {
			throw new ScanFailure(
				'PROTOCOL',
				'clamd called a body clean before it was all sent',
			);
		}
		return read;
	}

	async function feed(chunk: Uint8Array): Promise<void> {
		if (refused) return;
		if (!exchange.outcome) {
			size += chunk.byteLength;
			if (size > maxBytes) {
				refused = { status: 'unscannable', reason: 'too-large' };
				exchange.stop(aborted());
				return;
			}
			for (const frame of frames(chunk)) {
				await exchange.send(frame);
				if (exchange.outcome) break;
			}
		}
		// A verdict that came early stands; a failure does not pass unsaid.
		if (exchange.outcome) verdict();
	}

	return {
		get settled() {
			return refused !== undefined || exchange.outcome !== undefined;
		},
		onSettled: (listener) => exchange.onEnd(listener),
		write(chunk) {
			if (!(chunk instanceof Uint8Array)) {
				return Promise.reject(new TypeError('write takes a Uint8Array'));
			}
			if (ending) return Promise.reject(new Error('write after end'));
			return inTurn(() => feed(chunk));
		},
		end() {
			ending ??= inTurn(async () => {
				if (!refused) {
					await exchange.send(END_OF_BODY, true).catch(() => {});
					await new Promise<void>((resolve) => exchange.onEnd(resolve));
				}
				return verdict();
			});
			return ending;
		},
		abort() {
			exchange.stop(aborted());
		},
	};
}
