import type { z } from 'zod';
import { QueueError } from '../../../errors/queue-error';
import type { RetryOptions } from '../../types/flow';
import type { JobState, JobView, QueueCounts } from '../../types/queue';
import { pump, settleWaiters } from '../engine';
import { inState, type LocalState, viewOf } from '../state';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

export function get<S extends z.ZodType, R extends z.ZodType | undefined>(
	q: LocalState,
	id: string,
): JobView<S, R> | undefined {
	const job = q.jobs.get(id);
	return job ? viewOf<S, R>(q, job) : undefined;
}

export function list<S extends z.ZodType, R extends z.ZodType | undefined>(
	q: LocalState,
	state: JobState,
	page?: { offset?: number; limit?: number },
): JobView<S, R>[] {
	const name = q.definition.name;
	const offset = page?.offset ?? 0;
	const limit = page?.limit ?? DEFAULT_LIMIT;
	if (!Number.isInteger(offset) || offset < 0) {
		throw new TypeError(`list on "${name}": offset is a whole number from 0`);
	}
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
		throw new TypeError(
			`list on "${name}": limit is a whole number from 1 to ${MAX_LIMIT}`,
		);
	}
	return inState(q, state)
		.slice(offset, offset + limit)
		.map((job) => viewOf<S, R>(q, job));
}

export function counts(q: LocalState): QueueCounts {
	const count = (state: JobState) => inState(q, state).length;
	return {
		waiting: count('waiting'),
		delayed: count('delayed'),
		active: count('active'),
		completed: count('completed'),
		failed: count('failed'),
		paused: q.paused,
	};
}

export function pause(q: LocalState): void {
	q.paused = true;
}

export function resume(q: LocalState): void {
	q.paused = false;
	pump(q);
}

export function retry(q: LocalState, id: string, options?: RetryOptions): void {
	const name = q.definition.name;
	const fresh = options?.fresh;
	if (fresh !== undefined && typeof fresh !== 'boolean') {
		throw new TypeError(`retry on "${name}": fresh is true or false`);
	}
	const job = q.jobs.get(id);
	if (job?.state !== 'failed') {
		throw new QueueError(
			'NOT_FOUND',
			name,
			`retry on "${name}": job "${id}" is not failed`,
			id,
		);
	}
	job.state = 'waiting';
	job.seq = q.seq++;
	job.attempt = 0;
	job.retried = true;
	job.error = undefined;
	job.finished = undefined;
	job.runAt = q.now();
	if (fresh === true) job.steps.clear();
	pump(q);
}

export function remove(q: LocalState, id: string): void {
	const name = q.definition.name;
	const job = q.jobs.get(id);
	if (!job) {
		throw new QueueError(
			'NOT_FOUND',
			name,
			`remove on "${name}": no job "${id}"`,
			id,
		);
	}
	if (job.state === 'active') {
		throw new QueueError(
			'ACTIVE',
			name,
			`remove on "${name}": job "${id}" is running`,
			id,
		);
	}
	q.jobs.delete(id);
	settleWaiters(
		q,
		id,
		new QueueError(
			'NOT_FOUND',
			name,
			`finished on "${name}": job "${id}" was removed`,
			id,
		),
	);
}

export function cancel(q: LocalState, id: string): boolean {
	const name = q.definition.name;
	const job = q.jobs.get(id);
	if (!job || job.state === 'completed' || job.state === 'failed') {
		return false;
	}
	const canceled = new QueueError(
		'CANCELED',
		name,
		`job "${id}" on "${name}" was canceled`,
		id,
	);
	q.jobs.delete(id);
	settleWaiters(q, id, canceled);
	// The run, when there is one, ends on this reason and tells `canceled`.
	const running = job.abort;
	job.abort = undefined;
	running?.abort(canceled);
	pump(q);
	return true;
}
