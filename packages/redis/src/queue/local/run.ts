import type { z } from 'zod';
import { JobError } from '../../errors/job-error';
import { QueueError } from '../../errors/queue-error';
import { backoffDelay } from '../definition/backoff';
import { decodeData, encodeResult } from '../encode';
import { clampTimeout } from '../timers';
import {
	checkStepName,
	decodeStep,
	encodeStep,
} from '../worker/job/step-codec';
import { isStepRefusal, markStepRefusal } from '../worker/job/step-refusal';
import type { JobContext, StepOptions, WorkerEvents } from '../worker/types';
import { outcomeOf, prune, pump, settleWaiters } from './engine';
import type { LocalJob, LocalState, LocalWorker } from './state';

function emit<E extends keyof WorkerEvents>(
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

const asError = (thrown: unknown) =>
	thrown instanceof Error
		? { name: thrown.name, message: thrown.message }
		: { name: 'Error', message: String(thrown) };

/** The steps and key of one attempt, over the job's stored steps. */
function stepsOf(
	q: LocalState,
	job: LocalJob,
	signal: AbortSignal,
): Pick<JobContext<z.ZodType>, 'step' | 'key'> {
	const queue = q.definition.name;
	const ran = new Set<string>();
	const reason = () =>
		signal.reason instanceof QueueError
			? signal.reason
			: new QueueError(
					'LEASE_LOST',
					queue,
					`run on "${queue}": job "${job.id}" lost its lease`,
					job.id,
				);
	const step = async (
		name: string,
		fn: () => unknown,
		options?: StepOptions<z.ZodType>,
	) => {
		checkStepName(queue, 'step', name);
		if (ran.has(name)) {
			throw new TypeError(
				`step on "${queue}": step "${name}" already ran in this attempt`,
			);
		}
		ran.add(name);
		if (signal.aborted) throw reason();
		const read = (json: string) => {
			const decoded = decodeStep(json, options?.schema);
			if (decoded.ok) return decoded.value;
			throw markStepRefusal(
				new QueueError(
					'INVALID',
					queue,
					`step on "${queue}": step "${name}" holds a value the schema refuses`,
					job.id,
				),
			);
		};
		const stored = job.steps.get(name);
		if (stored !== undefined) return read(stored);
		const value = await fn();
		let json: string;
		try {
			json = encodeStep(queue, name, value, options?.schema, job.id);
		} catch (error) {
			if (error instanceof QueueError) markStepRefusal(error);
			throw error;
		}
		job.steps.set(name, json);
		if (signal.aborted) throw reason();
		return read(json);
	};
	return {
		step: step as JobContext<z.ZodType>['step'],
		key: (name) => `${queue}:${job.id}:${checkStepName(queue, 'key', name)}`,
	};
}

/** Starts one run of `job` on `worker`; the slot is taken before the first await. */
export function startRun(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
): void {
	const controller = new AbortController();
	job.state = 'active';
	job.attempt += 1;
	job.abort = controller;
	worker.running += 1;
	worker.active.add(job);
	void run(q, worker, job, controller).finally(() => {
		worker.running -= 1;
		worker.active.delete(job);
		if (worker.running === 0) {
			for (const resolve of worker.drain) resolve();
			worker.drain.clear();
		}
		pump(q);
	});
	emit(worker, 'active', { id: job.id, attempt: job.attempt });
}

async function run(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
	controller: AbortController,
): Promise<void> {
	const { definition } = q;
	const name = definition.name;
	const attempt = job.attempt;
	const started = Date.now();
	const decoded = decodeData(definition, job.data);
	if (!decoded.ok) {
		finishFailed(q, worker, job, attempt, {
			name: 'QueueError',
			message: 'INVALID: the stored data does not match the schema',
		});
		return;
	}
	const limit = clampTimeout(job.timeoutMs ?? definition.timeout);
	const timer =
		limit === undefined
			? undefined
			: setTimeout(
					() =>
						controller.abort(
							new QueueError(
								'TIMEOUT',
								name,
								`run on "${name}": job "${job.id}" ran past its timeout`,
								job.id,
							),
						),
					limit,
				);
	const aborted = new Promise<never>((_, reject) => {
		controller.signal.addEventListener('abort', () =>
			reject(controller.signal.reason),
		);
	});
	aborted.catch(() => {});
	const context: JobContext<z.ZodType> = {
		id: job.id,
		data: decoded.data,
		attempt,
		attempts: definition.attempts,
		signal: controller.signal,
		async progress(value) {
			if (typeof value !== 'number' || !(value >= 0 && value <= 100)) {
				throw new TypeError(
					`progress on "${name}": value is a number from 0 to 100`,
				);
			}
			job.progress = value;
			emit(worker, 'progress', { id: job.id, progress: value });
		},
		...stepsOf(q, job, controller.signal),
	};
	try {
		const value = await Promise.race([
			Promise.resolve().then(() => worker.handler(context as never)),
			aborted,
		]);
		if (job.abort !== controller) return;
		try {
			job.result = encodeResult(definition, value, name);
		} catch {
			// Zod issue codes stay out of the stored error, as with Redis.
			retryOrFail(
				q,
				worker,
				job,
				attempt,
				{
					name: 'QueueError',
					message: 'INVALID: the result does not match the result schema',
				},
				null,
			);
			return;
		}
		job.state = 'completed';
		job.finished = Date.now();
		job.abort = undefined;
		emit(worker, 'completed', {
			id: job.id,
			attempt,
			duration: Date.now() - started,
		});
		settleWaiters(q, job.id, job);
		prune(q);
	} catch (thrown) {
		if (job.abort !== controller) {
			// Canceled: the job is gone already.
			if (controller.signal.reason instanceof QueueError) {
				emit(worker, 'canceled', { id: job.id });
			}
			return;
		}
		const reason = controller.signal.aborted
			? (controller.signal.reason as QueueError)
			: undefined;
		if (reason?.code === 'CLOSED') {
			// The grace passed: the job goes back, as a lapsed lease would.
			job.state = 'waiting';
			job.abort = undefined;
			return;
		}
		if (reason?.code === 'TIMEOUT') {
			retryOrFail(
				q,
				worker,
				job,
				attempt,
				{
					name: 'TIMEOUT',
					message: 'the attempt ran past its timeout',
				},
				backoffDelay(attempt, definition.backoff),
			);
			return;
		}
		if (thrown instanceof QueueError && isStepRefusal(thrown)) {
			retryOrFail(
				q,
				worker,
				job,
				attempt,
				{
					name: 'QueueError',
					message: `INVALID: ${thrown.message}`,
				},
				null,
			);
			return;
		}
		const error = asError(thrown);
		let delay: number | null;
		if (thrown instanceof JobError) {
			delay = !thrown.retry
				? null
				: (thrown.retryIn ?? backoffDelay(attempt, definition.backoff));
		} else delay = backoffDelay(attempt, definition.backoff);
		retryOrFail(q, worker, job, attempt, error, delay);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

function retryOrFail(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
	attempt: number,
	error: { name: string; message: string },
	delay: number | null,
): void {
	job.abort = undefined;
	if (delay === null || attempt >= q.definition.attempts) {
		finishFailed(q, worker, job, attempt, error);
		return;
	}
	job.error = error;
	job.state = 'delayed';
	job.runAt = Date.now() + delay;
	emit(worker, 'retrying', { id: job.id, attempt, delay, error });
}

function finishFailed(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
	attempt: number,
	error: { name: string; message: string },
): void {
	job.abort = undefined;
	job.state = 'failed';
	job.error = error;
	job.finished = Date.now();
	emit(worker, 'failed', { id: job.id, attempt, error });
	const outcome = outcomeOf(q, job);
	if ('error' in outcome) settleWaiters(q, job.id, outcome.error);
	prune(q);
}
