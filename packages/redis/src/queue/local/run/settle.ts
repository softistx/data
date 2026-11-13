import { JobError } from '../../../errors/job-error';
import { QueueError } from '../../../errors/queue-error';
import { backoffDelay } from '../../definition/backoff';
import { encodeResult } from '../../encode';
import { isStepRefusal } from '../../worker/job/step-refusal';
import { outcomeOf, prune, settleWaiters } from '../engine';
import type { LocalJob, LocalState, LocalWorker } from '../state';
import { asError, emit } from './events';

type Stored = { name: string; message: string };

export function finishFailed(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
	attempt: number,
	error: Stored,
): void {
	job.abort = undefined;
	job.state = 'failed';
	job.error = error;
	job.finished = q.now();
	emit(worker, 'failed', { id: job.id, attempt, error });
	const outcome = outcomeOf(q, job);
	if ('error' in outcome) settleWaiters(q, job.id, outcome.error);
	prune(q);
}

/** The attempt failed: retried after `delay`, or failed for good when `delay` is null or the attempts are spent. */
export function retryOrFail(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
	attempt: number,
	error: Stored,
	delay: number | null,
): void {
	job.abort = undefined;
	if (delay === null || attempt >= q.definition.attempts) {
		finishFailed(q, worker, job, attempt, error);
		return;
	}
	job.error = error;
	job.state = 'delayed';
	job.runAt = q.now() + delay;
	emit(worker, 'retrying', { id: job.id, attempt, delay, error });
}

/** The handler returned `value`: store it and complete, or fail the attempt when the result schema refuses it. */
export function settleDone(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
	attempt: number,
	started: number,
	value: unknown,
): void {
	const { definition } = q;
	try {
		job.result = encodeResult(definition, value, definition.name);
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
	job.finished = q.now();
	job.abort = undefined;
	emit(worker, 'completed', {
		id: job.id,
		attempt,
		duration: q.now() - started,
	});
	settleWaiters(q, job.id, job);
	prune(q);
}

/** The handler threw, or the run was aborted: decide between a retry, a failure and a put back. */
export function settleThrown(
	q: LocalState,
	worker: LocalWorker,
	job: LocalJob,
	controller: AbortController,
	attempt: number,
	thrown: unknown,
): void {
	const { definition } = q;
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
		// The grace passed: as a lapsed lease is reclaimed in Redis, the job goes
		// back to waiting, or fails when this was its last attempt.
		if (attempt >= definition.attempts) {
			finishFailed(q, worker, job, attempt, {
				name: 'LeaseLapsed',
				message: 'lease lapsed',
			});
		} else {
			job.state = 'waiting';
			job.seq = q.seq++;
			job.abort = undefined;
		}
		return;
	}
	if (reason?.code === 'TIMEOUT') {
		retryOrFail(
			q,
			worker,
			job,
			attempt,
			{ name: 'TIMEOUT', message: 'the attempt ran past its timeout' },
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
			{ name: 'QueueError', message: `INVALID: ${thrown.message}` },
			null,
		);
		return;
	}
	let delay: number | null;
	if (thrown instanceof JobError) {
		delay = !thrown.retry
			? null
			: (thrown.retryIn ?? backoffDelay(attempt, definition.backoff));
	} else delay = backoffDelay(attempt, definition.backoff);
	retryOrFail(q, worker, job, attempt, asError(thrown), delay);
}
