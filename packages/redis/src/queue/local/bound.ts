import type { z } from 'zod';
import { QueueError } from '../../errors/queue-error';
import { resolveAdd } from '../binding/resolve-add';
import { durationMs } from '../duration';
import { encodeData } from '../encode';
import { clampTimeout } from '../timers';
import type { RetryOptions } from '../types/flow';
import type { JobHandle } from '../types/handle';
import type { AddOptions, BoundQueue, JobState } from '../types/queue';
import { resolveWork } from '../worker/worker';
import { insert, outcomeOf, pump, settleWaiters } from './engine';
import { scheduleSurface } from './schedules';
import { inState, type LocalState, viewOf } from './state';
import { startLocalWorker } from './worker';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

function refuseClosed(q: LocalState, call: string): void {
	if (!q.closed) return;
	const name = q.definition.name;
	throw new QueueError(
		'CLOSED',
		name,
		`${call} on "${name}": these local queues were closed`,
	);
}

type Encoded = { options: ReturnType<typeof resolveAdd>; data: string };

/** Adds one checked job and answers its id and whether it was already there. */
function addOne(
	q: LocalState,
	{ options, data }: Encoded,
): { id: string; deduplicated: boolean } {
	const now = Date.now();
	const { dedupe } = options;
	if (dedupe.mode === 't') {
		const held = q.throttle.get(dedupe.key);
		if (held && held.until > now) return { id: held.id, deduplicated: true };
	}
	const { id } = options;
	if (dedupe.mode === 'd') {
		const held = q.jobs.get(q.debounce.get(dedupe.key) ?? '');
		if (held && (held.state === 'waiting' || held.state === 'delayed')) {
			held.data = data;
			held.runAt = now + dedupe.waitMs;
			held.state = 'delayed';
			pump(q);
			return { id: held.id, deduplicated: true };
		}
	} else if (q.jobs.has(id)) {
		return { id, deduplicated: true };
	}
	const runAt = options.atMs >= 0 ? options.atMs : now + options.delayMs;
	insert(q, {
		id,
		data,
		priority: options.priority,
		runAt,
		timeoutMs: options.timeoutMs,
		group: options.group,
	});
	if (dedupe.mode === 'd') q.debounce.set(dedupe.key, id);
	if (dedupe.mode === 't') {
		q.throttle.set(dedupe.key, { id, until: now + dedupe.ttlMs });
	}
	pump(q);
	return { id, deduplicated: false };
}

function handleOf<R extends z.ZodType | undefined>(
	q: LocalState,
	bound: { cancel(id: string): Promise<boolean> },
	id: string,
	deduplicated: boolean,
): JobHandle<R> {
	const queue = q.definition.name;
	return {
		id,
		deduplicated,
		cancel: () => bound.cancel(id),
		finished(options) {
			const waitMs =
				options?.timeout === undefined
					? undefined
					: durationMs(options.timeout);
			if (
				options?.timeout !== undefined &&
				(waitMs === undefined || waitMs < 0)
			) {
				throw new TypeError(
					`finished on "${queue}": timeout is a whole number of milliseconds or a string such as '10m'`,
				);
			}
			const reject = (code: 'NOT_FOUND' | 'CLOSED', what: string) =>
				Promise.reject(
					new QueueError(
						code,
						queue,
						`finished on "${queue}": job "${id}" ${what}`,
						id,
					),
				);
			if (q.closed)
				return reject(
					'CLOSED',
					'cannot be waited on: these local queues were closed',
				);
			const job = q.jobs.get(id);
			if (!job) return reject('NOT_FOUND', 'is not in the queue');
			if (job.state === 'completed' || job.state === 'failed') {
				const outcome = outcomeOf(q, job);
				return 'error' in outcome
					? Promise.reject(outcome.error)
					: Promise.resolve(outcome.value as never);
			}
			return new Promise((resolve, reject) => {
				let timer: ReturnType<typeof setTimeout> | undefined;
				const waiter = {
					resolve(done: Parameters<typeof outcomeOf>[1]) {
						clearTimeout(timer);
						const outcome = outcomeOf(q, done);
						if ('error' in outcome) reject(outcome.error);
						else resolve(outcome.value as never);
					},
					reject(error: Error) {
						clearTimeout(timer);
						reject(error);
					},
				};
				const set = q.waiters.get(id) ?? new Set();
				set.add(waiter);
				q.waiters.set(id, set);
				if (waitMs !== undefined) {
					timer = setTimeout(() => {
						set.delete(waiter);
						reject(
							new QueueError(
								'WAIT_TIMEOUT',
								queue,
								`finished on "${queue}": job "${id}" did not finish within ${waitMs}ms`,
								id,
							),
						);
					}, clampTimeout(waitMs));
				}
			});
		},
	};
}

/** A queue bound to the process: the surface `bindQueue` gives, over memory. */
export function boundOf<S extends z.ZodType, R extends z.ZodType | undefined>(
	q: LocalState,
): BoundQueue<S, R> {
	const { definition } = q;
	const name = definition.name;
	const grouped = definition.groups !== undefined;
	const encode = (
		data: unknown,
		options: AddOptions | undefined,
		call: 'add' | 'addMany',
	): Encoded => ({
		options: resolveAdd(options, call, name, grouped),
		data: encodeData(definition, data, call),
	});
	const bound: BoundQueue<S, R> = {
		definition: definition as never,
		prefix: undefined,
		async add(data, options) {
			refuseClosed(q, 'add');
			const { id, deduplicated } = addOne(q, encode(data, options, 'add'));
			return handleOf<R>(q, bound, id, deduplicated);
		},
		async addMany(items) {
			refuseClosed(q, 'addMany');
			const encoded = items.map((item) =>
				encode(item.data, item.options, 'addMany'),
			);
			return encoded.map((job) => {
				const { id, deduplicated } = addOne(q, job);
				return handleOf<R>(q, bound, id, deduplicated);
			});
		},
		work(handler, options) {
			const { concurrency } = resolveWork(options, name);
			return startLocalWorker(q, handler as never, concurrency);
		},
		async get(id) {
			const job = q.jobs.get(id);
			return job ? viewOf<S, R>(q, job) : undefined;
		},
		async list(state: JobState, page) {
			const offset = page?.offset ?? 0;
			const limit = page?.limit ?? DEFAULT_LIMIT;
			if (!Number.isInteger(offset) || offset < 0) {
				throw new TypeError(
					`list on "${name}": offset is a whole number from 0`,
				);
			}
			if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
				throw new TypeError(
					`list on "${name}": limit is a whole number from 1 to ${MAX_LIMIT}`,
				);
			}
			return inState(q, state)
				.slice(offset, offset + limit)
				.map((job) => viewOf<S, R>(q, job));
		},
		async counts() {
			const count = (state: JobState) => inState(q, state).length;
			return {
				waiting: count('waiting'),
				delayed: count('delayed'),
				active: count('active'),
				completed: count('completed'),
				failed: count('failed'),
				paused: q.paused,
			};
		},
		async pause() {
			q.paused = true;
		},
		async resume() {
			q.paused = false;
			pump(q);
		},
		async retry(id: string, options?: RetryOptions) {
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
			job.attempt = 0;
			job.error = undefined;
			job.finished = undefined;
			job.runAt = Date.now();
			if (fresh === true) job.steps.clear();
			pump(q);
		},
		async remove(id) {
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
		},
		async cancel(id) {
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
		},
		schedules: scheduleSurface<S>(q),
	};
	return bound;
}
