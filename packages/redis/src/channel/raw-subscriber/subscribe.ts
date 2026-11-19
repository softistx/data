import { RedisError } from '../../errors/redis-error';
import type { Subscription } from '../pubsub';
import {
	CLOSE_WAIT_MS,
	type RawContext,
	type RawHandler,
	type RawSubscribeOptions,
	wait,
} from './context';
import { subscribeName, unsubscribeName } from './queue';

/** `RawSubscriber.subscribe`: counts a handler on `name`, SUBSCRIBEs the first one. */
export function subscribeTo(
	context: RawContext,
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
