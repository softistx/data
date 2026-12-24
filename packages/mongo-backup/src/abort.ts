/** The longest a clean-up is waited for once the call was aborted. */
const GRACE = 5000;

const ignore = (): undefined => undefined;

/**
 * `work`, or the signal's reason as soon as it aborts: a driver call that
 * never answers is then not waited for. `late` runs once such a call ends
 * all the same — for what it made. With an aborted signal, `work` is not
 * started.
 */
export async function raced<T>(
	signal: AbortSignal | undefined,
	work: () => T | PromiseLike<T>,
	late?: () => unknown,
): Promise<T> {
	if (!signal) return work();
	signal.throwIfAborted();
	const answer = Promise.withResolvers<T>();
	let abandoned = false;
	const onAbort = () => {
		abandoned = true;
		answer.reject(signal.reason);
	};
	signal.addEventListener('abort', onAbort, { once: true });
	const running = new Promise<T>((resolve) => resolve(work()));
	running
		.then(answer.resolve, answer.reject)
		.finally(() => signal.removeEventListener('abort', onAbort));
	const afterwards = () => (abandoned ? late?.() : undefined);
	running.then(afterwards, afterwards).catch(ignore);
	return answer.promise;
}

/**
 * A clean-up: waited for as it is, until the signal aborts — then for
 * `GRACE` more at most, and its failure ignored.
 */
export async function cleanUp(
	signal: AbortSignal | undefined,
	work: () => PromiseLike<unknown>,
): Promise<void> {
	if (!signal) {
		await work();
		return;
	}
	const answer = Promise.withResolvers<unknown>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const onAbort = () => {
		timer = setTimeout(answer.resolve, GRACE);
	};
	if (signal.aborted) onAbort();
	else signal.addEventListener('abort', onAbort, { once: true });
	new Promise((resolve) => resolve(work())).then(answer.resolve, answer.reject);
	try {
		await answer.promise;
	} catch (error) {
		if (!signal.aborted) throw error;
	} finally {
		clearTimeout(timer);
		signal.removeEventListener('abort', onAbort);
	}
}
