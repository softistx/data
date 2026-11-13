import type { z } from 'zod';
import { QueueError } from '../../../errors/queue-error';
import { decodeData } from '../../encode';
import { clampTimeout } from '../../timers';
import type { JobContext } from '../../worker/types';
import { pump } from '../engine';
import type { LocalJob, LocalState, LocalWorker } from '../state';
import { emit } from './events';
import { finishFailed, settleDone, settleThrown } from './settle';
import { stepsOf } from './steps';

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
	// `active` comes first, so a job whose data no longer decodes still shows it.
	emit(worker, 'active', { id: job.id, attempt: job.attempt });
	void run(q, worker, job, controller).finally(() => {
		worker.running -= 1;
		worker.active.delete(job);
		if (worker.running === 0) {
			for (const resolve of worker.drain) resolve();
			worker.drain.clear();
		}
		pump(q);
	});
}

/** The timer that aborts the run with `TIMEOUT`, or none when the job has no limit. */
function armTimeout(
	q: LocalState,
	job: LocalJob,
	controller: AbortController,
): ReturnType<typeof setTimeout> | undefined {
	const { definition } = q;
	const limit = clampTimeout(job.timeoutMs ?? definition.timeout);
	if (limit === undefined) return undefined;
	return setTimeout(
		() =>
			controller.abort(
				new QueueError(
					'TIMEOUT',
					definition.name,
					`run on "${definition.name}": job "${job.id}" ran past its timeout`,
					job.id,
				),
			),
		limit,
	);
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
	const started = q.now();
	const decoded = decodeData(definition, job.data);
	if (!decoded.ok) {
		finishFailed(q, worker, job, attempt, {
			name: 'QueueError',
			message: 'INVALID: the stored data does not match the schema',
		});
		return;
	}
	const timer = armTimeout(q, job, controller);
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
		settleDone(q, worker, job, attempt, started, value);
	} catch (thrown) {
		settleThrown(q, worker, job, controller, attempt, thrown);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}
