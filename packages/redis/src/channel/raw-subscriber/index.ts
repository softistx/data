import type { RedisClient } from 'bun';
import { RedisError } from '../../errors/redis-error';
import type { Subscription } from '../pubsub';
import {
	type RawContext,
	type RawHandler,
	type RawSubscriberOptions,
	report,
} from './context';
import { listen } from './dispatch';
import { subscribeName, unsubscribeName } from './queue';
import { open } from './restore';

export type {
	RawErrorInfo,
	RawHandler,
	RawSubscriberOptions,
} from './context';

/** Options of `RawSubscriber.subscribe`. */
export interface RawSubscribeOptions {
	/** Closes the subscription when aborted. */
	signal?: AbortSignal | undefined;
}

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
	 * done, `Subscription.close()` included. While Redis is down it waits for
	 * the connection. Never rejects.
	 */
	ready(): Promise<void>;
	/** Closes the connection and every subscription. Idempotent. */
	close(): Promise<void>;
}

/** The longest a close waits for commands still in flight. */
const CLOSE_WAIT_MS = 1000;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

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
		open: () => open(context),
	};
	context.listener = listen(context, 0);
	let closing: Promise<void> | undefined;

	function subscribe(
		name: string,
		handler: RawHandler,
		subscribeOptions: RawSubscribeOptions = {},
	): Subscription {
		if (context.closed) {
			throw new RedisError(
				'CLOSED',
				'',
				'subscriber.subscribe: this createRawSubscriber was closed; create another one to listen again',
			);
		}
		let set = context.handlers.get(name);
		if (!set) {
			set = new Set();
			context.handlers.set(name, set);
			subscribeName(context, name);
		}
		const own: RawHandler = (raw) => handler(raw);
		set.add(own);
		const { signal } = subscribeOptions;
		const close = async (): Promise<void> => {
			signal?.removeEventListener('abort', onAbort);
			const current = context.handlers.get(name);
			if (!current?.delete(own) || current.size > 0) return;
			context.handlers.delete(name);
			unsubscribeName(context, name);
			await Promise.race([context.queue, wait(CLOSE_WAIT_MS)]);
		};
		function onAbort(): void {
			void close();
		}
		if (signal?.aborted) void close();
		else signal?.addEventListener('abort', onAbort, { once: true });
		return { channel: name, close, [Symbol.asyncDispose]: close };
	}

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
			try {
				(redis as RedisClient | undefined)?.close();
			} catch (error) {
				report(context, error);
			}
		})();
		return closing;
	}

	return {
		subscribe,
		ready: () => context.queue,
		close,
		[Symbol.asyncDispose]: close,
	};
}
