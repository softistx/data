import type { RedisClient } from 'bun';
import type { z } from 'zod';
import { RedisError } from '../errors/redis-error';
import type { ChannelDefinition } from './define-channel';
import { acquire, defaultConnectionError } from './shared-subscriber';

/** A running subscription. Closing it gives back the connection it took. */
export interface Subscription extends AsyncDisposable {
	readonly channel: string;
	/** Idempotent. */
	close(): Promise<void>;
}

export interface SubscribeOptions {
	/**
	 * What to do with a message that does not match the schema, or with an
	 * error a handler throws. It is called instead of the handler, never
	 * beside it. The default writes to `console.error`: a listener's throw
	 * has nowhere to go, and dropping it silently is worse.
	 */
	onError?: (error: unknown, raw: string) => void;
	/**
	 * Receives the errors of the shared subscriber connection (a drop Bun gave
	 * up on, a refused SUBSCRIBE). They belong to the connection, not to a
	 * message, so they go to every subscription of the client. The default
	 * writes to `console.error`.
	 */
	onConnectionError?: (error: unknown) => void;
	/**
	 * Bounds the wait for the SUBSCRIBE and closes the subscription when
	 * aborted. An abort while waiting rejects `subscribe` with the signal's
	 * reason.
	 */
	signal?: AbortSignal;
}

/**
 * Publishes a message, checked against the channel's schema first.
 *
 * Gives back the number of subscribers Redis handed it to — **not** a
 * delivery guarantee: Redis pub/sub is fire-and-forget, and a subscriber that
 * is not connected at this instant never sees the message.
 */
export async function publish<S extends z.ZodType>(
	client: RedisClient,
	channel: ChannelDefinition<S>,
	payload: z.output<S>,
): Promise<number> {
	const result = channel.schema.safeParse(payload);
	if (!result.success) {
		throw new RedisError(
			'INVALID',
			channel.name,
			`This message does not match the schema "${channel.name}" carries: ` +
				result.error.issues.map((issue) => issue.message).join('; '),
			{ cause: result.error },
		);
	}
	return await client.publish(channel.name, JSON.stringify(result.data));
}

/**
 * Publishes `raw` as it is on a channel named at runtime: no schema, no
 * JSON. For a consumer with its own codec, read by {@link createRawSubscriber}.
 * Gives back the number of subscribers Redis handed it to, with the same
 * caveat as {@link publish}.
 */
export async function publishRaw(
	client: RedisClient,
	name: string,
	raw: string,
): Promise<number> {
	return await client.publish(name, raw);
}

/**
 * Listens to a channel, with each message parsed by its schema.
 *
 * ```ts
 * await using running = await subscribe(redis.client, userCreated, (user) => {
 * 	console.log('welcome', user.email);
 * });
 * ```
 *
 * A subscriber connection can run no other command, which is Redis's own
 * rule, so this **duplicates** the client: one connection per client, shared
 * by every `subscribe` on it (and by that client's wiring channels), through
 * {@link createRawSubscriber}. It subscribes again after a Redis restart or
 * an outage longer than Bun's reconnect budget; a message published while the
 * connection is down is lost. The last `close()` closes the connection; the
 * client passed in is untouched, and is still the one to `publish` with.
 * Connection errors go to `onConnectionError` (default `console.error`), not
 * to `onError`, which is about messages.
 *
 * Resolves once SUBSCRIBE went through, or once Bun's reconnect budget is
 * spent (about 10–30 s with the default `maxRetries`); it then listens as
 * soon as Redis is back. Pass `signal` to bound it.
 */
export async function subscribe<S extends z.ZodType>(
	client: RedisClient,
	channel: ChannelDefinition<S>,
	handler: (payload: z.output<S>) => void | Promise<void>,
	options: SubscribeOptions = {},
): Promise<Subscription> {
	const onError =
		options.onError ??
		((error: unknown, raw: string) => {
			console.error(
				`subscribe("${channel.name}"): dropped a message`,
				{ raw },
				error,
			);
		});

	const { signal } = options;
	signal?.throwIfAborted();
	const { subscriber, release } = acquire(
		client,
		options.onConnectionError ?? defaultConnectionError,
	);
	let running: Subscription;
	try {
		running = subscriber.subscribe(
			channel.name,
			async (raw) => {
				try {
					await handler(decode(channel, raw));
				} catch (error) {
					// A listener's throw has nowhere to go: Bun would see an
					// unhandled rejection and end the process.
					try {
						onError(error, raw);
					} catch (fromOnError) {
						// The last resort must not be able to throw either — a
						// logger with a dead transport would otherwise end the
						// process through the very handler that exists to stop that.
						console.error(
							`subscribe("${channel.name}"): onError threw`,
							fromOnError,
						);
					}
				}
			},
			{ signal },
		);
	} catch (error) {
		await release();
		throw error;
	}
	let closing: Promise<void> | undefined;
	const onAbort = () => void close();
	const close = () => {
		signal?.removeEventListener('abort', onAbort);
		closing ??= (async () => {
			// Giving the connection back is the part that must always happen,
			// and a later call must be able to see it done.
			try {
				await running.close();
			} finally {
				await release();
			}
		})();
		return closing;
	};

	const wait = abortion(signal);
	try {
		await Promise.race([subscriber.ready(), wait.promise]);
	} catch (error) {
		await close();
		throw error;
	} finally {
		wait.dispose();
	}
	// After the wait: the raw handler goes with the signal, and so must the
	// lease, the connection and the connection-error sink.
	signal?.addEventListener('abort', onAbort, { once: true });
	if (signal?.aborted) {
		await close();
		throw signal.reason;
	}
	return { channel: channel.name, close, [Symbol.asyncDispose]: close };
}

/** A promise that never resolves and rejects with the reason once `signal` aborts; `dispose` removes its listener. */
function abortion(signal: AbortSignal | undefined): {
	promise: Promise<never>;
	dispose: () => void;
} {
	let fail = () => {};
	const promise = new Promise<never>((_, reject) => {
		if (!signal) return;
		fail = () => reject(signal.reason);
		if (signal.aborted) fail();
		else signal.addEventListener('abort', fail, { once: true });
	});
	return { promise, dispose: () => signal?.removeEventListener('abort', fail) };
}

/** Parses `raw` as JSON and checks it with the channel's schema. */
function decode<S extends z.ZodType>(
	channel: ChannelDefinition<S>,
	raw: string,
): z.output<S> {
	const result = channel.schema.safeParse(JSON.parse(raw));
	if (!result.success) {
		throw new RedisError(
			'INVALID',
			channel.name,
			`A message on "${channel.name}" does not match its schema: ` +
				result.error.issues.map((issue) => issue.message).join('; '),
			{ cause: result.error },
		);
	}
	return result.data as z.output<S>;
}
