import type { RedisClient } from 'bun';

/** What `connectInBackground` takes, and what an instance's `background` is. */
export interface BackgroundConnectOptions {
	/**
	 * Called once per outage, when Redis is judged down, with the error that
	 * showed it: the first attempt's, or the close Bun reports once it has given
	 * up on a connection that dropped. Not called again while the retries go
	 * on. A throw is swallowed: a log line that fails must not stop the
	 * reconnect.
	 */
	onDown?: (error: unknown) => void;
	/** Called once per outage, when Redis answers after `onDown`. Never called if it answered at once. */
	onUp?: () => void;
	/**
	 * The wait between two attempts, doubling from `initialMs` up to `maxMs`.
	 * Defaults to 200 ms and 5 s.
	 */
	backoff?: { initialMs?: number; maxMs?: number };
}

/** The background connect of one client. */
export interface BackgroundConnection {
	/** Settles once the client is first connected, or never if it is stopped first. */
	readonly connected: Promise<void>;
	/**
	 * Ends the retries, of the first connection and of every later drop. The
	 * client is not closed. A second call does nothing. `client.close()` ends
	 * them too.
	 */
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
 * established, and only `maxRetries` times: when the first `connect()` fails,
 * or the retries are spent, it stays closed and every command throws until the
 * process restarts. This is the retry it lacks. It starts over each time Bun
 * gives a connection up, with the same backoff, until `stop()` or
 * `client.close()`.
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
 * connected is only watched, and a caller that still calls `client.connect()`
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

	// Bun runs `onclose` when it has given up on a connection (its `maxRetries`
	// spent), not at each drop it still retries. That is the moment this takes
	// over. The handler already on the client keeps being called. It also runs
	// at each failed `connect()` and at `close()`, so it counts only while a
	// connection that was made is being watched.
	const previous = client.onclose;
	let watching = false;
	let closed: ((error: unknown) => void) | undefined;
	const onclose: NonNullable<RedisClient['onclose']> = function (
		this: RedisClient,
		error: Error,
	) {
		try {
			previous?.call(this, error);
		} finally {
			if (watching) {
				watching = false;
				closed?.(error);
			}
		}
	};
	client.onclose = onclose;
	// `client.close()` is the owner ending the client: it ends the retries too,
	// as `stop()` does, so a close without `stop()` does not bring it back.
	const originalClose = client.close;
	const ownClose: RedisClient['close'] = function (this: RedisClient) {
		abort.abort();
		return originalClose.call(this);
	};
	client.close = ownClose;
	signal.addEventListener('abort', () => {
		if (client.onclose === onclose) client.onclose = previous;
		if (client.close === ownClose) client.close = originalClose;
		closed?.(undefined);
	});

	const run = async (): Promise<void> => {
		let first = true;
		let outage: { error: unknown } | undefined;
		while (!signal.aborted) {
			let wait = initial;
			let down = false;
			if (outage !== undefined) {
				down = true;
				const { error } = outage;
				safely(() => options.onDown?.(error));
			}
			while (!signal.aborted) {
				try {
					if (!client.connected) await client.connect();
					if (signal.aborted) return;
					if (down) safely(options.onUp);
					break;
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
			if (signal.aborted) return;
			if (first) {
				first = false;
				resolveConnected();
			}
			// Connected: wait for Bun to give the connection up, then start over.
			const closing = new Promise<unknown>((resolve) => {
				closed = resolve;
			});
			watching = true;
			if (!client.connected) {
				watching = false;
				outage = { error: new Error('the connection closed') };
				continue;
			}
			const error = await closing;
			if (signal.aborted) return;
			outage = { error };
		}
	};

	let resolveConnected: () => void = () => undefined;
	const connected = new Promise<void>((resolve) => {
		resolveConnected = resolve;
	});
	void run();
	return { connected, stop: () => abort.abort() };
}
