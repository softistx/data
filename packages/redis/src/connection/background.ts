import type { RedisClient } from 'bun';
import { watchClose } from './background-watch';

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

/** The pause bounds are whole milliseconds: anything else would spin or never wait. */
function checkBackoff(backoff: BackgroundConnectOptions['backoff']): void {
	for (const [name, value] of [
		['initialMs', backoff?.initialMs],
		['maxMs', backoff?.maxMs],
	] as const) {
		if (value !== undefined && !(Number.isInteger(value) && value >= 1)) {
			throw new TypeError(
				`connectInBackground: backoff.${name} is not a pause; it is a whole number of milliseconds, at least 1`,
			);
		}
	}
}

/**
 * Connects the client, trying again with a growing pause until it answers or
 * `signal` aborts. `down` is whether an outage was already reported; the
 * result says whether the client is connected, and whether an outage was
 * reported on the way.
 */
async function connectUntilUp(
	client: RedisClient,
	signal: AbortSignal,
	options: BackgroundConnectOptions,
	bounds: { initial: number; max: number },
	reported: boolean,
): Promise<{ connected: boolean }> {
	let wait = bounds.initial;
	let down = reported;
	while (!signal.aborted) {
		try {
			if (!client.connected) await client.connect();
			if (signal.aborted) break;
			if (down) safely(options.onUp);
			return { connected: true };
		} catch (error) {
			if (signal.aborted) break;
			if (!down) {
				down = true;
				safely(() => options.onDown?.(error));
			}
			await pause(wait, signal);
			wait = Math.min(wait * 2, bounds.max);
		}
	}
	return { connected: false };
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
	checkBackoff(options.backoff);
	const abort = new AbortController();
	const { signal } = abort;
	const initial = options.backoff?.initialMs ?? INITIAL_MS;
	const bounds = {
		initial,
		max: Math.max(initial, options.backoff?.maxMs ?? MAX_MS),
	};
	const watch = watchClose(client, signal, () => abort.abort());

	let resolveConnected: () => void = () => undefined;
	const connected = new Promise<void>((resolve) => {
		resolveConnected = resolve;
	});

	const run = async (): Promise<void> => {
		let first = true;
		let outage: { error: unknown } | undefined;
		while (!signal.aborted) {
			if (outage !== undefined) {
				const { error } = outage;
				safely(() => options.onDown?.(error));
			}
			const up = await connectUntilUp(
				client,
				signal,
				options,
				bounds,
				outage !== undefined,
			);
			if (!up.connected) return;
			if (first) {
				first = false;
				resolveConnected();
			}
			// Connected: wait for Bun to give the connection up, then start over.
			const closing = watch.next();
			if (closing === undefined) {
				outage = { error: new Error('the connection closed') };
				continue;
			}
			const error = await closing;
			if (signal.aborted) return;
			outage = { error };
		}
	};

	void run();
	return { connected, stop: () => abort.abort() };
}
