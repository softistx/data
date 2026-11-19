import type { RedisClient } from 'bun';
import type { Subscription } from '../pubsub';
import {
	CLOSE_WAIT_MS,
	type RawContext,
	type RawHandler,
	type RawSubscribeOptions,
	type RawSubscriberOptions,
	report,
	wait,
} from './context';
import { listen } from './dispatch';
import { subscribeTo } from './subscribe';

export type {
	RawErrorInfo,
	RawHandler,
	RawSubscribeOptions,
	RawSubscriberOptions,
} from './context';

/** One connection that listens to any number of channels named at runtime. */
export interface RawSubscriber extends AsyncDisposable {
	/**
	 * Listens to `name`, handing each message as the raw string Redis carried.
	 * The first handler of a name sends SUBSCRIBE, the last one to close sends
	 * UNSUBSCRIBE. Throws a `CLOSED` `RedisError` once the subscriber is closed.
	 */
	subscribe(
		name: string,
		handler: RawHandler,
		options?: RawSubscribeOptions,
	): Subscription;
	/**
	 * Resolves once the SUBSCRIBE and UNSUBSCRIBE commands issued so far are
	 * done, `Subscription.close()` included, or once Bun's reconnect budget is
	 * spent (about 10–30 s with default `maxRetries`); it then listens as soon
	 * as Redis is back. Never rejects.
	 */
	ready(): Promise<void>;
	/** Closes the connection and every subscription. Idempotent. */
	close(): Promise<void>;
}

/**
 * One shared, reconnecting subscriber connection for channels known only at
 * runtime, with no schema and no wire format: the handler gets the raw string.
 *
 * ```ts
 * const subscriber = createRawSubscriber(redis.client, { onError: log });
 * const room = subscriber.subscribe(`room:${id}`, (raw) => send(raw));
 * await subscriber.ready();
 * await publishRaw(redis.client, `room:${id}`, 'hello');
 * await room.close();
 * ```
 *
 * It duplicates the client once, on the first `subscribe()`. Delivery is at
 * most once: a message published while the connection is down is lost.
 */
export function createRawSubscriber(
	client: RedisClient,
	options: RawSubscriberOptions = {},
): RawSubscriber {
	const context: RawContext = {
		client,
		handlers: new Map(),
		live: new Map(),
		onError: options.onError ?? ((error) => console.error(error)),
		generation: 0,
		listener: () => undefined,
		connection: undefined,
		current: undefined,
		queue: Promise.resolve(),
		closed: false,
		retry: undefined,
		attempt: 0,
	};
	context.listener = listen(context, 0);
	let closing: Promise<void> | undefined;

	function close(): Promise<void> {
		closing ??= (async () => {
			context.closed = true;
			clearTimeout(context.retry);
			context.handlers.clear();
			context.live.clear();
			// Bounded: a command stuck while the connection is down must not hang.
			await Promise.race([context.queue, wait(CLOSE_WAIT_MS)]);
			const redis = await Promise.race([
				context.connection?.catch(() => undefined),
				wait(CLOSE_WAIT_MS),
			]);
			// A duplicate that opens after the wait above is closed when it does.
			if (!redis)
				void context.connection?.then(
					(late) => {
						try {
							late.close();
						} catch (error) {
							report(context, error);
						}
					},
					() => undefined,
				);
			try {
				(redis as RedisClient | undefined)?.close();
			} catch (error) {
				report(context, error);
			}
		})();
		return closing;
	}

	return {
		subscribe: (name, handler, subscribeOptions) =>
			subscribeTo(context, name, handler, subscribeOptions),
		ready: () => context.queue,
		close,
		[Symbol.asyncDispose]: close,
	};
}
