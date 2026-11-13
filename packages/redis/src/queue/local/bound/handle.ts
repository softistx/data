import type { z } from 'zod';
import { QueueError } from '../../../errors/queue-error';
import { durationMs } from '../../duration';
import { clampTimeout } from '../../timers';
import type { JobHandle } from '../../types/handle';
import { outcomeOf } from '../engine';
import type { LocalJob, LocalState } from '../state';

function refuse(
	q: LocalState,
	id: string,
	code: 'NOT_FOUND' | 'CLOSED',
	what: string,
): Promise<never> {
	const queue = q.definition.name;
	return Promise.reject(
		new QueueError(
			code,
			queue,
			`finished on "${queue}": job "${id}" ${what}`,
			id,
		),
	);
}

/** `finished` of one job: its result, or the error it ended with, or a wait that ran out. */
function finishedOf(
	q: LocalState,
	id: string,
	options?: { timeout?: number | string },
): Promise<unknown> {
	const queue = q.definition.name;
	const waitMs =
		options?.timeout === undefined ? undefined : durationMs(options.timeout);
	if (options?.timeout !== undefined && (waitMs === undefined || waitMs < 0)) {
		throw new TypeError(
			`finished on "${queue}": timeout is a whole number of milliseconds or a string such as '10m'`,
		);
	}
	if (q.closed) {
		return refuse(
			q,
			id,
			'CLOSED',
			'cannot be waited on: these local queues were closed',
		);
	}
	const job = q.jobs.get(id);
	if (!job) return refuse(q, id, 'NOT_FOUND', 'is not in the queue');
	if (job.state === 'completed' || job.state === 'failed') {
		const done = outcomeOf(q, job);
		return 'error' in done
			? Promise.reject(done.error)
			: Promise.resolve(done.value as never);
	}
	return new Promise((resolve, reject) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const waiter = {
			resolve(ended: LocalJob) {
				clearTimeout(timer);
				const done = outcomeOf(q, ended);
				if ('error' in done) reject(done.error);
				else resolve(done.value as never);
			},
			reject(error: Error) {
				clearTimeout(timer);
				reject(error);
			},
		};
		const set = q.waiters.get(id) ?? new Set();
		set.add(waiter);
		q.waiters.set(id, set);
		if (waitMs === undefined) return;
		timer = setTimeout(() => {
			set.delete(waiter);
			if (set.size === 0) q.waiters.delete(id);
			reject(
				new QueueError(
					'WAIT_TIMEOUT',
					queue,
					`finished on "${queue}": job "${id}" did not finish within ${waitMs}ms`,
					id,
				),
			);
		}, clampTimeout(waitMs));
	});
}

export function handleOf<R extends z.ZodType | undefined>(
	q: LocalState,
	cancel: (id: string) => Promise<boolean>,
	id: string,
	deduplicated: boolean,
): JobHandle<R> {
	return {
		id,
		deduplicated,
		cancel: () => cancel(id),
		finished: (options) => finishedOf(q, id, options) as never,
	};
}
