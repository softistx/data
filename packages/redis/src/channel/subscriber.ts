import type { RedisClient } from 'bun';
import { RedisError } from '../errors/redis-error';
import type { Subscription } from './pubsub';

/** Options of {@link createSubscriber}. */
export interface SubscriberOptions {
	/**
	 * Receives the connection and command errors of the shared subscriber
	 * (a drop, a refused SUBSCRIBE), and the error a handler throws. Never
	 * thrown into a caller. The default writes to `console.error`.
	 */
	onError?: (error: unknown) => void;
}

/** One connection that listens to any number of channels named at runtime. */
export interface Subscriber {
	/**
	 * Listens to `name`, handing each message as the raw string Redis carried.
	 * The first handler of a name sends SUBSCRIBE, the last one to close sends
	 * UNSUBSCRIBE; several handlers of one name share one SUBSCRIBE. Throws a
	 * `CONNECTION` `RedisError` once the subscriber is closed.
	 */
	subscribe(name: string, handler: (raw: string) => void): Subscription;
	/** Resolves once every SUBSCRIBE and UNSUBSCRIBE issued so far is done. Never rejects. */
	ready(): Promise<void>;
	/** Closes the subscriber connection and every subscription. Idempotent. */
	close(): Promise<void>;
}

/** The longest `close()` waits for commands still in flight. */
const CLOSE_WAIT_MS = 1000;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * One shared subscriber connection for channels known only at runtime, with
 * no schema and no wire format: the handler gets the raw string.
 *
 * ```ts
 * const subscriber = createSubscriber(redis.client, { onError: log });
 * const room = subscriber.subscribe(`room:${id}`, (raw) => send(raw));
 * await subscriber.ready();
 * await publishRaw(redis.client, `room:${id}`, 'hello');
 * await room.close();
 * ```
 *
 * It duplicates the client once, on the first `subscribe()`. Bun reconnects a
 * lost connection by itself but does not restore its subscriptions, and fires
 * `onconnect` after the first connection too: each `onconnect` subscribes the
 * live channels again (harmless on the server) with a new listener and drops
 * the previous one, so delivery stays single and the listener list bounded.
 * Delivery is at most once: messages published while the connection is down
 * are lost.
 */
export function createSubscriber(
	client: RedisClient,
	options: SubscriberOptions = {},
): Subscriber {
	const handlers = new Map<string, Set<(raw: string) => void>>();
	let connection: Promise<RedisClient> | undefined;
	let queue: Promise<void> = Promise.resolve();
	let closed = false;
	let generation = 0;

	const report = (error: unknown): void => {
		try {
			(options.onError ?? console.error)(error);
		} catch (fromOnError) {
			// The last resort cannot throw: a dead logger must not end the process.
			console.error('createSubscriber: onError threw', fromOnError);
		}
	};
	const dispatch = (name: string, raw: string): void => {
		for (const handler of [...(handlers.get(name) ?? [])]) {
			try {
				handler(raw);
			} catch (error) {
				report(error);
			}
		}
	};
	const listen = (own: number) => (raw: string, name: string) => {
		if (own === generation) dispatch(name, raw);
	};
	let listener = listen(generation);

	function open(): Promise<RedisClient> {
		connection ??= client.duplicate().then((redis) => {
			redis.onconnect = () => enqueue(restore);
			redis.onclose = (error) => {
				if (!closed) report(error);
			};
			return redis;
		});
		return connection;
	}

	function enqueue(command: (redis: RedisClient) => Promise<unknown>): void {
		queue = queue.then(async () => {
			if (closed) return;
			try {
				await command(await open());
			} catch (error) {
				report(error);
			}
		});
	}

	async function restore(redis: RedisClient): Promise<void> {
		const previous = listener;
		listener = listen(++generation);
		for (const name of handlers.keys()) {
			await redis.subscribe(name, listener);
			// Bun keeps every listener of a channel: drop the inert one.
			await redis.unsubscribe(name, previous);
		}
	}

	function subscribe(
		name: string,
		handler: (raw: string) => void,
	): Subscription {
		if (closed) {
			throw new RedisError(
				'CONNECTION',
				name,
				'This subscriber is closed: create another one to listen again.',
			);
		}
		let set = handlers.get(name);
		if (!set) {
			set = new Set();
			handlers.set(name, set);
			enqueue((redis) => redis.subscribe(name, listener));
		}
		const own = (raw: string) => handler(raw);
		set.add(own);
		const close = async (): Promise<void> => {
			const current = handlers.get(name);
			if (!current?.delete(own) || current.size > 0) return;
			handlers.delete(name);
			enqueue((redis) => redis.unsubscribe(name));
			await queue;
		};
		return { channel: name, close, [Symbol.asyncDispose]: close };
	}

	return {
		subscribe,
		ready: () => queue,
		async close() {
			if (closed) return;
			closed = true;
			handlers.clear();
			// Bounded: a SUBSCRIBE stuck while the connection is down must not hang.
			await Promise.race([queue, wait(CLOSE_WAIT_MS)]);
			const redis = await Promise.race([
				connection?.catch(() => undefined),
				wait(CLOSE_WAIT_MS),
			]);
			(redis as RedisClient | undefined)?.close();
		},
	};
}
