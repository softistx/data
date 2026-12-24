import { QueueError } from '../../errors/queue-error';
import { decodeResult } from '../encode';
import { MAX_TIMER_MS } from '../timers';
import { startRun } from './run/run';
import { dueSchedules, nextScheduleAt } from './schedules';
import type { LocalJob, LocalState } from './state';
import { inState } from './state';

/** Adds a job whose options are already resolved; `held` answers an existing id. */
export function insert(
	q: LocalState,
	job: {
		id: string;
		data: string;
		priority: number;
		runAt: number;
		timeoutMs: number | undefined;
		group: string;
	},
): void {
	const now = q.now();
	q.jobs.set(job.id, {
		...job,
		state: job.runAt > now ? 'delayed' : 'waiting',
		attempt: 0,
		seq: q.seq++,
		error: undefined,
		added: now,
		finished: undefined,
		progress: 0,
		result: undefined,
		steps: new Map(),
		retried: false,
		abort: undefined,
	});
}

/** The next waiting job a worker may take: lowest priority number, oldest first, groups under their cap. */
function nextWaiting(q: LocalState): LocalJob | undefined {
	const cap = q.definition.groups?.concurrency ?? 0;
	const running = new Map<string, number>();
	if (cap > 0) {
		for (const job of q.jobs.values()) {
			if (job.state === 'active') {
				running.set(job.group, (running.get(job.group) ?? 0) + 1);
			}
		}
	}
	return inState(q, 'waiting').find(
		(job) => cap === 0 || (running.get(job.group) ?? 0) < cap,
	);
}

/** Moves due jobs and schedules along, hands waiting jobs to free workers, re-arms the timer. */
export function pump(q: LocalState): void {
	if (q.closed) return;
	const now = q.now();
	// Promoted in due order, each with a fresh seq as Redis scores it on entering `ready`.
	for (const job of inState(q, 'delayed')) {
		if (job.runAt > now) break;
		job.state = 'waiting';
		job.seq = q.seq++;
	}
	if (hasWorker(q)) dueSchedules(q, now);
	if (!q.paused) {
		for (const worker of q.workers) {
			while (!worker.closed && worker.running < worker.concurrency) {
				const job = nextWaiting(q);
				if (!job) break;
				startRun(q, worker, job);
			}
		}
	}
	for (const worker of q.workers) {
		if (worker.closed || (worker.running === 0 && !canClaim(q))) {
			for (const resolve of [...worker.idle]) resolve();
			worker.idle.clear();
		}
	}
	// A claim of the Redis engine trims too, so a job past its age goes with no
	// other job finishing; with no worker, nothing does.
	if (hasWorker(q)) prune(q);
	sweepKeys(q, now);
	arm(q);
}

function canClaim(q: LocalState): boolean {
	return !q.paused && nextWaiting(q) !== undefined;
}

export function hasWorker(q: LocalState): boolean {
	for (const worker of q.workers) if (!worker.closed) return true;
	return false;
}

/**
 * One timer per queue, for the earliest delayed job or schedule, or, with a
 * worker, the next finished job to pass its age.
 */
function arm(q: LocalState): void {
	if (q.timer !== undefined) clearTimeout(q.timer);
	q.timer = undefined;
	let at = Number.POSITIVE_INFINITY;
	for (const job of q.jobs.values()) {
		if (job.state === 'delayed') at = Math.min(at, job.runAt);
	}
	if (hasWorker(q)) at = Math.min(at, nextScheduleAt(q));
	const expiry = hasWorker(q) ? nextExpiry(q) : Number.POSITIVE_INFINITY;
	// Retention alone never keeps the process alive.
	const background = !hasWorker(q) || at === Number.POSITIVE_INFINITY;
	at = Math.min(at, expiry);
	if (at === Number.POSITIVE_INFINITY) return;
	const wait = Math.min(Math.max(at - q.now(), 0), MAX_TIMER_MS);
	q.timer = setTimeout(() => pump(q), wait);
	if (background) q.timer.unref?.();
}

/** When the next finished job passes its age. */
function nextExpiry(q: LocalState): number {
	const { keepCompleted, keepFailed } = q.definition;
	let at = Number.POSITIVE_INFINITY;
	for (const job of q.jobs.values()) {
		if (job.finished === undefined) continue;
		if (job.state === 'failed') {
			at = Math.min(at, job.finished + keepFailed);
		} else if (job.state === 'completed' && keepCompleted !== false) {
			at = Math.min(at, job.finished + keepCompleted.age);
		}
	}
	return at;
}

/** Settles every `finished` waiting on `id`. */
export function settleWaiters(
	q: LocalState,
	id: string,
	job: LocalJob | Error,
): void {
	const set = q.waiters.get(id);
	if (!set) return;
	q.waiters.delete(id);
	for (const waiter of set) {
		if (job instanceof Error) waiter.reject(job);
		else waiter.resolve(job);
	}
}

/** What `finished` resolves or rejects with for a job that ended. */
export function outcomeOf(
	q: LocalState,
	job: LocalJob,
): { value: unknown } | { error: QueueError } {
	const queue = q.definition.name;
	if (job.state === 'failed') {
		return {
			error: new QueueError(
				'FAILED',
				queue,
				`finished on "${queue}": job "${job.id}" failed: ${job.error?.message ?? ''}`,
				job.id,
				job.error,
			),
		};
	}
	const decoded = decodeResult(q.definition, job.result);
	if (!decoded.ok) {
		return {
			error: new QueueError(
				'INVALID',
				queue,
				`finished on "${queue}": job "${job.id}" holds a result the result schema refuses`,
				job.id,
			),
		};
	}
	return { value: decoded.value };
}

/**
 * Forgets the dedupe keys that can no longer act: a throttle whose window
 * passed, a debounce whose job completed or is gone.
 */
function sweepKeys(q: LocalState, now: number): void {
	for (const [key, held] of q.throttle) {
		if (held.until <= now) q.throttle.delete(key);
	}
	// Like Redis, which lets the key lapse and checks the job when it is read:
	// a job that ran stays named (a failed one can be retried) until it
	// completes or goes.
	for (const [key, id] of q.debounce) {
		const state = q.jobs.get(id)?.state;
		if (state === undefined || state === 'completed') q.debounce.delete(key);
	}
}

/** Drops finished jobs past their retention: age first, then count. */
export function prune(q: LocalState): void {
	const now = q.now();
	const { keepCompleted, keepFailed } = q.definition;
	for (const job of inState(q, 'failed')) {
		if (now - (job.finished ?? now) >= keepFailed) q.jobs.delete(job.id);
	}
	const done = inState(q, 'completed');
	if (keepCompleted === false) {
		for (const job of done) q.jobs.delete(job.id);
		return;
	}
	done.forEach((job, i) => {
		if (
			i >= keepCompleted.count ||
			now - (job.finished ?? now) >= keepCompleted.age
		) {
			q.jobs.delete(job.id);
		}
	});
}

/** Stops the queue: timers off, every run aborted, every waiter rejected. */
export function shutdown(q: LocalState): void {
	q.closed = true;
	const name = q.definition.name;
	for (const worker of q.workers) {
		worker.closed = true;
		for (const resolve of [...worker.idle]) resolve();
		worker.idle.clear();
		for (const job of worker.active) {
			job.abort?.abort(
				new QueueError(
					'CLOSED',
					name,
					`run on "${name}": these local queues were closed`,
					job.id,
				),
			);
		}
	}
	if (q.timer !== undefined) clearTimeout(q.timer);
	q.timer = undefined;
	for (const id of [...q.waiters.keys()]) {
		settleWaiters(
			q,
			id,
			new QueueError(
				'CLOSED',
				name,
				`finished on "${name}": these local queues were closed`,
				id,
			),
		);
	}
}
