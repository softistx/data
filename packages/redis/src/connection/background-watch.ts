import type { RedisClient } from 'bun';

/** What watching a client's closes gives the retry loop. */
export interface CloseWatch {
	/**
	 * Starts waiting for the next close. `undefined` when the client is not
	 * connected, so there is nothing to wait for. Otherwise a promise of the
	 * error Bun closed with, or `undefined` once the watch is stopped.
	 */
	next(): Promise<unknown> | undefined;
}

/**
 * Hooks the client's `onclose` and `close` for as long as `signal` is not
 * aborted, and puts both back as they were when it is.
 *
 * Bun runs `onclose` when it has given up on a connection (its `maxRetries`
 * spent), not at each drop it still retries. That is the moment the retry loop
 * takes over. The handler already on the client keeps being called. `onclose`
 * also runs at each failed `connect()` and at `close()`, so a call counts only
 * while a connection that was made is being watched, and only if the client
 * reports itself closed. `client.close()` is the owner ending the client: it
 * ends the retries too, as `stop()` does, so a close without `stop()` does not
 * bring it back.
 */
export function watchClose(
	client: RedisClient,
	signal: AbortSignal,
	end: () => void,
): CloseWatch {
	const previous = client.onclose;
	let watching = false;
	let closed: ((error: unknown) => void) | undefined;
	const onclose: NonNullable<RedisClient['onclose']> = function (
		this: RedisClient,
		error: Error,
	) {
		try {
			previous?.call(this, error);
		} finally {
			if (watching && !client.connected) {
				watching = false;
				closed?.(error);
			}
		}
	};
	client.onclose = onclose;
	const originalClose = client.close;
	const ownClose: RedisClient['close'] = function (this: RedisClient) {
		end();
		return originalClose.call(this);
	};
	client.close = ownClose;
	signal.addEventListener('abort', () => {
		if (client.onclose === onclose) client.onclose = previous;
		if (client.close === ownClose) client.close = originalClose;
		closed?.(undefined);
	});
	return {
		next() {
			const closing = new Promise<unknown>((resolve) => {
				closed = resolve;
			});
			watching = true;
			if (!client.connected) {
				watching = false;
				return undefined;
			}
			return closing;
		},
	};
}
