import { QueueError } from '../../errors/queue-error';
import { durationMs } from '../duration';
import { clampTimeout } from '../timers';
import type { Handler, Worker, WorkerEvents } from '../worker/types';
import { pump } from './engine';
import type { LocalState, LocalWorker } from './state';

const DEFAULT_GRACE = 30_000;

/** Starts a worker on the local queue: the surface of a Redis worker, no connection. */
export function startLocalWorker(
	q: LocalState,
	handler: Handler<never, never>,
	concurrency: number,
): Worker {
	const name = q.definition.name;
	if (q.closed) {
		throw new QueueError(
			'CLOSED',
			name,
			`work on "${name}": these local queues were closed`,
		);
	}
	const worker: LocalWorker = {
		handler: handler as LocalWorker['handler'],
		concurrency,
		running: 0,
		closed: false,
		listeners: {},
		idle: new Set(),
		drain: new Set(),
		active: new Set(),
	};
	q.workers.add(worker);
	let closing: Promise<void> | undefined;
	const close = (options?: { grace?: number | string }): Promise<void> => {
		if (closing) return closing;
		const grace =
			options?.grace === undefined ? DEFAULT_GRACE : durationMs(options.grace);
		if (grace === undefined) {
			throw new TypeError(
				`close on "${name}": grace is a whole number of milliseconds or a string such as '10m'`,
			);
		}
		worker.closed = true;
		closing = (async () => {
			if (worker.running > 0) {
				let timer: ReturnType<typeof setTimeout> | undefined;
				await Promise.race([
					new Promise<void>((resolve) => worker.drain.add(resolve)),
					new Promise<void>((resolve) => {
						timer = setTimeout(resolve, clampTimeout(grace));
					}),
				]);
				clearTimeout(timer);
				for (const job of worker.active) {
					job.abort?.abort(
						new QueueError(
							'CLOSED',
							name,
							`run on "${name}": the worker closed before job "${job.id}" finished`,
							job.id,
						),
					);
				}
			}
			q.workers.delete(worker);
			pump(q);
		})();
		return closing;
	};
	const worked: Worker = {
		close,
		idle: () =>
			new Promise<void>((resolve) => {
				worker.idle.add(resolve);
				pump(q);
			}),
		on(event, listener) {
			type Listener = (payload: WorkerEvents[typeof event]) => unknown;
			const held = worker.listeners[event] as Set<Listener> | undefined;
			const set = held ?? new Set<Listener>();
			worker.listeners[event] = set as never;
			set.add(listener);
			return () => {
				set.delete(listener);
			};
		},
		[Symbol.asyncDispose]: () => close(),
	};
	pump(q);
	return worked;
}
