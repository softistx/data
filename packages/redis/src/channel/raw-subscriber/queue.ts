import type { RedisClient } from 'bun';
import { type RawContext, report } from './context';
import { open } from './restore';

/** Runs `command` after the ones before it, on the open connection. Never rejects. */
export function enqueue(
	context: RawContext,
	command: (redis: RedisClient) => Promise<unknown>,
): void {
	context.queue = context.queue.then(async () => {
		if (context.closed) return;
		try {
			await command(await open(context));
		} catch (error) {
			report(context, error);
		}
	});
}

/**
 * SUBSCRIBE `name` once per generation: a queued command skips a name that
 * was dropped meanwhile, or that a restore already subscribed.
 */
export function subscribeName(context: RawContext, name: string): void {
	enqueue(context, async (redis) => {
		if (!context.handlers.has(name)) return;
		if (context.live.get(name) === context.generation) return;
		context.live.set(name, context.generation);
		// The listener lives on this connection: a restore on it replaces it.
		context.current = redis;
		try {
			await redis.subscribe(name, context.listener);
		} catch (error) {
			context.live.delete(name);
			throw error;
		}
	});
}

/** UNSUBSCRIBE `name`, unless a handler came back to it before this ran. */
export function unsubscribeName(context: RawContext, name: string): void {
	enqueue(context, async (redis) => {
		if (context.handlers.has(name)) return;
		context.live.delete(name);
		await redis.unsubscribe(name);
	});
}
