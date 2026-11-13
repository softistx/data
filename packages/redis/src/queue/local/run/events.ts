import type { WorkerEvents } from '../../worker/types';
import type { LocalWorker } from '../state';

/** Tells the worker's listeners; a throwing or rejecting one goes to `error`, never to the run. */
export function emit<E extends keyof WorkerEvents>(
	worker: LocalWorker,
	event: E,
	payload: WorkerEvents[E],
): void {
	const set = worker.listeners[event] as
		| Set<(payload: WorkerEvents[E]) => unknown>
		| undefined;
	if (!set) return;
	for (const listener of [...set]) {
		try {
			const returned = listener(payload) as PromiseLike<unknown> | undefined;
			if (typeof returned?.then === 'function') {
				returned.then(undefined, (thrown: unknown) => {
					if (event !== 'error') emit(worker, 'error', thrown);
				});
			}
		} catch (thrown) {
			if (event !== 'error') emit(worker, 'error', thrown);
		}
	}
}

/** The stored form of a thrown value. */
export const asError = (thrown: unknown) =>
	thrown instanceof Error
		? { name: thrown.name, message: thrown.message }
		: { name: 'Error', message: String(thrown) };
