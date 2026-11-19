import type { RedisClient } from 'bun';
import { createRawSubscriber, type RawSubscriber } from './raw-subscriber';

interface Lease {
	readonly subscriber: RawSubscriber;
	/** The subscriptions holding this subscriber. */
	count: number;
}

const leases = new WeakMap<RedisClient, Lease>();

/**
 * The one reconnecting subscriber connection a client's typed `subscribe`
 * calls share. The first call creates it, the last `release` closes it, so a
 * client with no subscription holds no extra connection. Connection errors
 * have no subscription to go to: they are written to `console.error`.
 */
export function acquire(client: RedisClient): {
	subscriber: RawSubscriber;
	release: () => Promise<void>;
} {
	let lease = leases.get(client);
	if (!lease) {
		lease = {
			subscriber: createRawSubscriber(client, {
				onError: (error, info) =>
					console.error(
						`subscribe${info.channel ? `("${info.channel}")` : ''}: subscriber connection error`,
						error,
					),
			}),
			count: 0,
		};
		leases.set(client, lease);
	}
	const held = lease;
	held.count += 1;
	let released: Promise<void> | undefined;
	const release = () => {
		released ??= (async () => {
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
