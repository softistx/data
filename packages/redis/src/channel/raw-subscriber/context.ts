import type { RedisClient } from 'bun';

/** What a raw handler is given, and may return: a rejection goes to `onError`. */
export type RawHandler = (raw: string) => void | Promise<void>;

/** Where an error of a raw subscriber happened. */
export interface RawErrorInfo {
	/** The channel the error is about; none for a connection error. */
	channel?: string | undefined;
	/** The message a handler was given when it failed. */
	raw?: string | undefined;
}

/** Options of `createRawSubscriber`. */
export interface RawSubscriberOptions {
	/**
	 * Receives connection and command errors, and what a handler throws or
	 * rejects with. Never thrown into a caller. The default writes to
	 * `console.error`.
	 */
	onError?: ((error: unknown, info: RawErrorInfo) => void) | undefined;
}

/** Options of `RawSubscriber.subscribe`. */
export interface RawSubscribeOptions {
	/** Closes the subscription when aborted. */
	signal?: AbortSignal | undefined;
}

/** The state the files of a raw subscriber share. */
export interface RawContext {
	readonly client: RedisClient;
	readonly handlers: Map<string, Set<RawHandler>>;
	/** Per name, the generation whose listener a SUBSCRIBE on the open connection carries. */
	readonly live: Map<string, number>;
	readonly onError: NonNullable<RawSubscriberOptions['onError']>;
	/** Bumped by each restore; a listener of an older generation is inert. */
	generation: number;
	listener: (raw: string, name: string) => void;
	connection: Promise<RedisClient> | undefined;
	/** The connection the live subscriptions were made on. */
	current: RedisClient | undefined;
	queue: Promise<void>;
	closed: boolean;
	retry: ReturnType<typeof setTimeout> | undefined;
	attempt: number;
}

/** Hands `error` to `onError`, whose own failure must not end the process. */
export function report(
	context: RawContext,
	error: unknown,
	info: RawErrorInfo = {},
): void {
	try {
		context.onError(error, info);
	} catch (fromOnError) {
		console.error('createRawSubscriber: onError threw', fromOnError);
	}
}

/** The longest a close waits for commands still in flight. */
export const CLOSE_WAIT_MS = 1000;
export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
