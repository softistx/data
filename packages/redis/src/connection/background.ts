import type { RedisClient } from 'bun';

/** What `connectInBackground` takes, and what an instance's `background` is. */
export interface BackgroundConnectOptions {
	/**
	 * Called once, when the first attempt fails and Redis is judged down, with
	 * that attempt's error. Not called again while the retries go on. A throw
	 * is swallowed: a log line that fails must not stop the reconnect.
	 */
	onDown?: (error: unknown) => void;
	/** Called once, when Redis answers after `onDown`. Never called if it answered at once. */
	onUp?: () => void;
	/**
	 * The wait between two attempts, doubling from `initialMs` up to `maxMs`.
	 * Defaults to 200 ms and 5 s.
	 */
	backoff?: { initialMs?: number; maxMs?: number };
}

/** The background connect of one client. */
export interface BackgroundConnection {
	/** Settles once the client is connected, or never if it is stopped first. */
	readonly connected: Promise<void>;
	/** Ends the retries. The client is not closed. A second call does nothing. */
	stop(): void;
}

const INITIAL_MS = 200;
const MAX_MS = 5_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(done, ms);
		function done() {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		}
		signal.addEventListener('abort', done);
	});
}

function safely(call: (() => void) | undefined): void {
	try {
		call?.();
	} catch {
		// A callback's failure is the caller's, and must not end the retries.
	}
}

/**
 * Connects an unconnected Bun client without waiting for it, and tries again
 * with a growing pause until Redis answers.
 *
 * Bun's client reconnects by itself only a connection that was once
 * established: when the first `connect()` fails, it stays failed and every
 * command throws until the process restarts. This is the retry it lacks.
 *
 * ```ts
 * const client = new RedisClient(url, { enableOfflineQueue: false });
 * const background = connectInBackground(client, {
 *   onDown: (error) => log.warn('redis unavailable', error),
 *   onUp: () => log.info('redis is back'),
 * });
 * // on shutdown
 * background.stop();
 * ```
 *
 * `openRedis` does this for a `client` that is not connected yet; call it
 * yourself only for a client used without `openRedis`. A client that already
 * connected is left alone, and a caller that still calls `client.connect()`
 * itself breaks nothing: a second `connect()` on the same client is harmless.
 */
export function connectInBackground(
	client: RedisClient,
	options: BackgroundConnectOptions = {},
): BackgroundConnection {
	for (const [name, value] of [
		['initialMs', options.backoff?.initialMs],
		['maxMs', options.backoff?.maxMs],
	] as const) {
		if (value !== undefined && !(Number.isInteger(value) && value >= 1)) {
			throw new TypeError(
				`connectInBackground: backoff.${name} is not a pause; it is a whole number of milliseconds, at least 1`,
			);
		}
	}
	const abort = new AbortController();
	const { signal } = abort;
	const initial = options.backoff?.initialMs ?? INITIAL_MS;
	const max = Math.max(initial, options.backoff?.maxMs ?? MAX_MS);

	const run = async (): Promise<void> => {
		let wait = initial;
		let down = false;
		while (!signal.aborted) {
			try {
				if (!client.connected) await client.connect();
				if (signal.aborted) return;
				if (down) safely(options.onUp);
				return;
			} catch (error) {
				if (signal.aborted) return;
				if (!down) {
					down = true;
					safely(() => options.onDown?.(error));
				}
				await pause(wait, signal);
				wait = Math.min(wait * 2, max);
			}
		}
	};

	const connected = new Promise<void>((resolve) => {
		void run().then(() => {
			if (!signal.aborted) resolve();
		});
	});
	return { connected, stop: () => abort.abort() };
}
