import type { RedisClient } from 'bun';
import { type RawContext, report } from './context';
import { listen } from './dispatch';
import { enqueue } from './queue';

const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 10_000;

/**
 * Opens the one subscriber connection: a duplicate of the client. Each
 * `onconnect` (the first included) subscribes the live names again; a
 * connection Bun gave up on, or that never opened, is replaced.
 */
export function open(context: RawContext): Promise<RedisClient> {
	context.connection ??= create(context).catch((error: unknown) => {
		context.connection = undefined;
		scheduleReopen(context, undefined);
		throw error;
	});
	return context.connection;
}

async function create(context: RawContext): Promise<RedisClient> {
	const redis = await context.client.duplicate();
	redis.onconnect = () => enqueue(context, (r) => restore(context, r));
	redis.onclose = (error) => lost(context, redis, error);
	try {
		await redis.connect();
	} catch (error) {
		redis.close();
		throw error;
	}
	return redis;
}

/**
 * Subscribes every name with a new listener and drops the previous one: Bun
 * keeps every listener of a channel, so delivery stays single and the list
 * bounded. A name a queued SUBSCRIBE already made at this generation is skipped.
 */
async function restore(context: RawContext, redis: RedisClient): Promise<void> {
	const previous = context.listener;
	const reused = context.current === redis;
	context.current = redis;
	context.attempt = 0;
	context.listener = listen(context, ++context.generation);
	for (const name of [...context.handlers.keys()]) {
		if (context.live.get(name) === context.generation) continue;
		context.live.set(name, context.generation);
		try {
			await redis.subscribe(name, context.listener);
		} catch (error) {
			context.live.delete(name);
			throw error;
		}
		if (reused) await redis.unsubscribe(name, previous);
	}
}

function lost(context: RawContext, redis: RedisClient, error: unknown): void {
	if (context.closed) return;
	report(context, error);
	if (!redis.connected) scheduleReopen(context, redis);
}

/**
 * After a backoff, replaces `dead` with a fresh duplicate that subscribes
 * again, unless Bun reconnected it meanwhile. Unref'd, so it never keeps the
 * process alive; `close()` clears it.
 */
function scheduleReopen(
	context: RawContext,
	dead: RedisClient | undefined,
): void {
	if (context.closed || context.retry) return;
	const delay = Math.min(RETRY_MIN_MS * 2 ** context.attempt, RETRY_MAX_MS);
	context.retry = setTimeout(() => {
		context.retry = undefined;
		if (context.closed || dead?.connected) return;
		context.attempt += 1;
		if (dead) {
			context.connection = undefined;
			context.current = undefined;
		}
		try {
			dead?.close();
		} catch {
			// already closed
		}
		// A duplicate that is already connected fires no `onconnect`.
		enqueue(context, (redis) => restore(context, redis));
	}, delay);
	context.retry.unref();
}
