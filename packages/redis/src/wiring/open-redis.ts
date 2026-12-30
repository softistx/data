import { connectInBackground } from '../connection/background';
import { connectRedis, type RedisConnection } from '../connection/connect';
import { openLife } from '../queue/binding/life';
import { checkInstance } from './config/checks';
import {
	isCache,
	isChannel,
	isIdempotency,
	isPresence,
	isQueue,
	isRateLimit,
	wiredOf,
} from './config/kinds';
import type { InstanceConfig, RedisConfig } from './config/types';
import type { InstanceContext, WiringContext } from './context';
import type {
	AnyCache,
	AnyChannel,
	AnyIdempotency,
	AnyPresence,
	AnyQueue,
	AnyRateLimit,
	Redis,
} from './types';
import { wire } from './wire';

async function open(
	name: string,
	instance: InstanceConfig<object, object>,
): Promise<InstanceContext> {
	let connection: RedisConnection | undefined;
	if (instance.uri !== undefined) {
		connection = await connectRedis(instance.uri, instance.clientOptions);
	}
	const client = connection?.client ?? instance.client;
	if (!client) {
		// Unreachable: `checkInstance` runs on every instance in the same loop,
		// just before this, and refuses one with neither — from `defineRedis`
		// or from here, whichever the application called. This is what narrows
		// `client` for the return below, and the sentence is what a reader
		// would see if that check ever moved.
		throw new TypeError(
			`openRedis: instance "${name}" has neither uri nor client.`,
		);
	}
	// A client handed in and not connected: the connect is ours, retried until
	// Redis answers. Bun's own reconnect only covers a connection once made.
	const background =
		connection === undefined && !client.connected
			? connectInBackground(client, instance.background)
			: undefined;
	return {
		name,
		client,
		prefix: instance.prefix,
		caches: wiredOf<AnyCache>(instance.caches, isCache),
		channels: wiredOf<AnyChannel>(instance.channels, isChannel),
		limits: wiredOf<AnyRateLimit>(instance.limits, isRateLimit),
		idempotency: wiredOf<AnyIdempotency>(instance.idempotency, isIdempotency),
		queues: wiredOf<AnyQueue>(instance.queues, isQueue),
		presence: wiredOf<AnyPresence>(instance.presence, isPresence),
		enqueueTimeoutMs: instance.enqueueTimeoutMs,
		connection,
		background,
	};
}

/**
 * Opens every client the configuration names, and gives back the Redis.
 *
 * ```ts
 * import * as caches from './caches';
 * import * as channels from './channels';
 * import * as limits from './limits';
 *
 * export const redis = await openRedis(
 *   defineRedis({ uri: process.env.REDIS_URL!, caches, channels, limits }),
 * );
 *
 * await redis.cache.sessions.remember({ userId }, () => load(userId));
 * await redis.channels.users.publish({ id: userId, event: 'created' });
 * await redis.limits.login.enforce({ ip });
 * ```
 *
 * `openRedis`, not `createRedis`: `AGENTS.md` reserves `create*` for an
 * assembly that does no I/O, and `openMongo` takes the same verb for the same
 * reason. This one opens connections, so it takes the verb that says so.
 *
 * The checks run here as well as in `defineRedis`: a configuration is often
 * built in one file and connected in another, and this is the call a stack
 * trace points at. If one instance fails to open, the ones already open are
 * closed before the error leaves.
 */
export async function openRedis<C>(config: RedisConfig<C>): Promise<Redis<C>> {
	const entries = Object.entries(config.instances) as [
		string,
		InstanceConfig<object, object>,
	][];
	const instances: InstanceContext[] = [];
	try {
		for (const [name, instance] of entries) {
			checkInstance('openRedis', name, instance);
			instances.push(await open(name, instance));
		}
	} catch (error) {
		for (const opened of instances) {
			opened.background?.stop();
			await opened.connection?.close();
		}
		throw error;
	}
	const ctx: WiringContext = {
		instances,
		caches: new Map(),
		channels: new Map(),
		limits: new Map(),
		idempotency: new Map(),
		queues: new Map(),
		presence: new Map(),
		life: openLife(),
		subscriptions: new Set(),
		abort: new AbortController(),
	};
	return wire<C>(ctx);
}
