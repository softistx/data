/**
 * One connection to `clamd`: bytes out, one NUL-terminated reply back. It ends
 * once, with that reply or with a `ScanFailure`, and its socket, timers and
 * signal listener go with it.
 *
 * The socket is `Bun.connect`'s: `clamd` may reply and close while a body is
 * still being sent, and on Bun `node:net` can then lose the reply to the write
 * error.
 */
import type { Socket, SocketHandler } from 'bun';
import { ScanFailure } from './errors/scan-failure';
import type { Address } from './options';

export type Outcome =
	| {
			readonly reply: string;
			/** The reply came before the last bytes were sent. */
			readonly early: boolean;
	  }
	| { readonly failure: ScanFailure };

export interface ExchangeOptions {
	address: Address;
	connectTimeoutMs: number;
	timeoutMs: number;
	signal?: AbortSignal | undefined;
}

export interface Exchange {
	readonly outcome: Outcome | undefined;
	/** Calls `listener` once when the exchange ends; returns how to stop listening. */
	onEnd(listener: () => void): () => void;
	/** Resolves once the socket has taken the bytes, or a reply is in. */
	send(bytes: Uint8Array, last?: boolean): Promise<void>;
	/** Ends the exchange, if it has not ended already. */
	stop(failure: ScanFailure): void;
}

/** No reply `clamd` gives to these commands comes near this. */
const LONGEST_REPLY = 8192;

export function aborted(signal?: AbortSignal): ScanFailure {
	return new ScanFailure('ABORTED', 'the scan was aborted', {
		cause: signal?.reason,
	});
}

function unreachable(cause?: unknown): ScanFailure {
	return new ScanFailure('UNREACHABLE', 'could not connect to clamd', {
		cause,
	});
}

async function dial(
	address: Address,
	socket: SocketHandler<undefined>,
): Promise<unknown> {
	return 'unix' in address
		? Bun.connect({ unix: address.unix, socket })
		: Bun.connect({ ...address, socket });
}

export async function openExchange(
	options: ExchangeOptions,
): Promise<Exchange> {
	const { signal } = options;
	if (signal?.aborted) throw aborted(signal);
	const listeners = new Set<() => void>();
	const chunks: Buffer[] = [];
	let socket: Socket | undefined;
	let received = 0;
	let outcome: Outcome | undefined;
	let sentAll = false;
	let socketError: unknown;
	let onDrain: (() => void) | undefined;
	let onOpen: (() => void) | undefined;

	const onAbort = () => stop(aborted(signal));
	const deadline = setTimeout(() => {
		stop(
			new ScanFailure(
				'TIMEOUT',
				`no verdict from clamd in ${options.timeoutMs}ms`,
			),
		);
	}, options.timeoutMs);
	const connecting = setTimeout(() => {
		stop(
			new ScanFailure(
				'UNREACHABLE',
				`could not connect to clamd in ${options.connectTimeoutMs}ms`,
			),
		);
	}, options.connectTimeoutMs);

	function finish(result: Outcome): void {
		if (outcome) return;
		outcome = result;
		clearTimeout(deadline);
		clearTimeout(connecting);
		signal?.removeEventListener('abort', onAbort);
		socket?.terminate();
		for (const listener of [...listeners]) listener();
		listeners.clear();
	}
	function stop(failure: ScanFailure): void {
		finish({ failure });
	}
	function onEnd(listener: () => void): () => void {
		if (outcome) queueMicrotask(listener);
		else listeners.add(listener);
		return () => listeners.delete(listener);
	}

	function read(data: Buffer): void {
		if (outcome) return;
		const end = data.indexOf(0);
		chunks.push(end === -1 ? data : data.subarray(0, end));
		received += end === -1 ? data.length : end;
		if (received > LONGEST_REPLY) {
			stop(new ScanFailure('PROTOCOL', 'clamd sent a reply without an end'));
		} else if (end !== -1) {
			const reply = Buffer.concat(chunks).toString('utf8');
			finish({ reply, early: !sentAll });
		}
	}

	const handler: SocketHandler<undefined> = {
		open(opened) {
			// Given up while it was connecting.
			if (outcome) return opened.terminate();
			socket = opened;
			clearTimeout(connecting);
			onOpen?.();
		},
		data: (_, data) => read(data),
		drain: () => onDrain?.(),
		error: (_, error) => {
			socketError = error;
		},
		connectError: (_, error) => stop(unreachable(error)),
		// Comes after the last `data`: whatever was sent has been read.
		close: (_, error) => {
			stop(
				new ScanFailure(
					'PROTOCOL',
					'clamd closed the connection before a complete reply',
					{ cause: error ?? socketError },
				),
			);
		},
	};

	signal?.addEventListener('abort', onAbort, { once: true });
	await new Promise<void>((resolve) => {
		onOpen = resolve;
		onEnd(resolve);
		dial(options.address, handler).catch((error: unknown) => {
			stop(unreachable(error));
		});
	});
	const opening = outcome as Outcome | undefined;
	if (opening && 'failure' in opening) throw opening.failure;

	/** Resolves when the socket takes more, or the exchange has ended. */
	function drained(): Promise<void> {
		return new Promise((resolve) => {
			const stopListening = onEnd(resolve);
			onDrain = () => {
				onDrain = undefined;
				stopListening();
				resolve();
			};
		});
	}

	async function write(bytes: Uint8Array, last: boolean): Promise<void> {
		let at = 0;
		while (!outcome && socket && at < bytes.byteLength) {
			const taken = socket.write(bytes.subarray(at));
			if (taken > 0) at += taken;
			if (last && at === bytes.byteLength) sentAll = true;
			// A closing socket takes nothing and never drains: `close` ends this.
			if (at < bytes.byteLength) await drained();
		}
		// Lets a reply that is already in be read before the next write.
		if (!outcome) await new Promise((next) => setImmediate(next));
	}

	return {
		get outcome() {
			return outcome;
		},
		onEnd,
		stop,
		async send(bytes, last = false) {
			await write(bytes, last);
			if (outcome && 'failure' in outcome) throw outcome.failure;
		},
	};
}
