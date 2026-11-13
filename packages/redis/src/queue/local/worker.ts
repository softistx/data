import { QueueError } from '../../errors/queue-error';
import type { Duration } from '../duration';
import { clampTimeout } from '../timers';
import { resolveGrace } from '../worker/close';
import type { Handler, Worker, WorkerEvents } from '../worker/types';
import { pump } from './engine';
import type { LocalState, LocalWorker } from './state';

/** Stops the worker taking jobs; its running ones get `grace` ms, then are aborted with `CLOSED`. */
async function closeWorker(
	q: LocalState,
	worker: LocalWorker,
	grace: number,
): Promise<void> {
	const name = q.definition.name;
	worker.closed = true;
	if (worker.running > 0) {
		let timer: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([
			new Promise<void>((resolve) => worker.drain.add(resolve)),
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, clampTimeout(grace));
			}),
		]);
		clearTimeout(timer);
		const settled = new Promise<void>((resolve) => worker.drain.add(resolve));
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
		// The aborted runs settle (back to waiting, or failed) before `close` answers.
		if (worker.running > 0) await settled;
	}
	q.workers.delete(worker);
	pump(q);
}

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
	const close = (options?: { grace?: Duration }): Promise<void> => {
		if (closing) return closing;
		let grace: number;
		try {
			grace = resolveGrace(options, name);
		} catch (error) {
			return Promise.reject(error);
		}
		closing = closeWorker(q, worker, grace);
		return closing;
	};
	const worked: Worker = {
		close,
		idle: () =>
			worker.closed || q.closed
				? Promise.resolve()
				: new Promise<void>((resolve) => {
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
