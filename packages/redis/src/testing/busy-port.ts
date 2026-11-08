/** How `retryOnBusyPort` tries again. */
export interface BusyPortOptions {
	/** Starts in all, the first included. Defaults to 5. */
	attempts?: number | undefined;
	/** The pause after the first failed attempt, in ms; it grows by this much each time. Defaults to 100. */
	delayMs?: number | undefined;
}

/**
 * What `redis-memory-server` (`Port N already in use`), `mongodb-memory-server`
 * (`Port "N" already in use`) and the system (`EADDRINUSE`) say when the port
 * they were given is taken.
 */
const BUSY = /already in use|EADDRINUSE/i;

/**
 * Runs `start`, and runs it again when it failed because its port was taken.
 *
 * The test servers ask the OS for a free port, release it, then spawn the
 * server on it. On a machine where several suites start at once, another
 * process can take the port in between, and that one start fails with
 * "Port N already in use" although the port is free again on the next try.
 * `startTestRedis` already wraps its start in this; use it around the start of
 * any other in-memory server:
 *
 * ```ts
 * const replSet = await retryOnBusyPort(() => MongoMemoryReplSet.create());
 * ```
 *
 * Only a busy-port error is retried, after 100 ms, then 200 ms…; any other
 * error is thrown at once, and so is the last busy-port error when the
 * attempts are spent.
 */
export async function retryOnBusyPort<T>(
	start: () => Promise<T>,
	options: BusyPortOptions = {},
): Promise<T> {
	const attempts = options.attempts ?? 5;
	const delayMs = options.delayMs ?? 100;
	for (let attempt = 1; ; attempt += 1) {
		try {
			return await start();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (attempt >= attempts || !BUSY.test(message)) throw error;
			await Bun.sleep(delayMs * attempt);
		}
	}
}
