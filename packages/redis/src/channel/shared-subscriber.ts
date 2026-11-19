import type { RedisClient } from 'bun';
import { createRawSubscriber, type RawSubscriber } from './raw-subscriber';

/** Receives the connection errors of a client's shared subscriber. */
export type ConnectionErrorSink = (error: unknown) => void;

/**
 * What a `subscribe` without `onConnectionError` uses: the one place a
 * connection error would otherwise be lost, so it is written to the console.
 * One function, so subscriptions that use it share one line per error.
 */
export const defaultConnectionError: ConnectionErrorSink = (error) => {
	console.error('subscribe: subscriber connection error', error);
};

interface Lease {
	readonly subscriber: RawSubscriber;
	/** The subscriptions holding this subscriber. */
	count: number;
	/** The sinks of those subscriptions, counted: one function may serve several. */
	readonly sinks: Map<ConnectionErrorSink, number>;
}

const leases = new WeakMap<RedisClient, Lease>();

/**
 * The one reconnecting subscriber connection a client's typed `subscribe`
 * calls share. The first call creates it, the last `release` closes it, so a
 * client with no subscription holds no extra connection. A connection error
 * has no subscription of its own: it goes to every holder's `sink`.
 */
export function acquire(
	client: RedisClient,
	sink: ConnectionErrorSink,
): {
	subscriber: RawSubscriber;
	release: () => Promise<void>;
} {
	let lease = leases.get(client);
	if (!lease) {
		const sinks = new Map<ConnectionErrorSink, number>();
		lease = {
			subscriber: createRawSubscriber(client, {
				onError: (error) => {
					for (const each of [...sinks.keys()]) {
						try {
							const result: unknown = each(error);
							if (result instanceof Promise)
								result.catch((fromSink: unknown) =>
									console.error('subscribe: onConnectionError threw', fromSink),
								);
						} catch (fromSink) {
							console.error('subscribe: onConnectionError threw', fromSink);
						}
					}
				},
			}),
			count: 0,
			sinks,
		};
		leases.set(client, lease);
	}
	const held = lease;
	held.count += 1;
	held.sinks.set(sink, (held.sinks.get(sink) ?? 0) + 1);
	let released: Promise<void> | undefined;
	const release = () => {
		released ??= (async () => {
			const uses = (held.sinks.get(sink) ?? 1) - 1;
			if (uses > 0) held.sinks.set(sink, uses);
			else held.sinks.delete(sink);
			held.count -= 1;
			if (held.count > 0) return;
			// Dropped from the map first, so a subscribe arriving now gets a
			// subscriber of its own rather than one that is closing.
			if (leases.get(client) === held) leases.delete(client);
			await held.subscriber.close();
		})();
		return released;
	};
	return { subscriber: held.subscriber, release };
}
