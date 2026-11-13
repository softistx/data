import type { z } from 'zod';
import { QueueError } from '../../../errors/queue-error';
import {
	checkStepName,
	decodeStep,
	encodeStep,
} from '../../worker/job/step-codec';
import { markStepRefusal } from '../../worker/job/step-refusal';
import type { JobContext, StepOptions } from '../../worker/types';
import type { LocalJob, LocalState } from '../state';

/** The steps and key of one attempt, over the job's stored steps. */
export function stepsOf(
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
	const read = (name: string, json: string, schema?: z.ZodType) => {
		const decoded = decodeStep(json, schema);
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
		const stored = job.steps.get(name);
		if (stored !== undefined) return read(name, stored, options?.schema);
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
		return read(name, json, options?.schema);
	};
	return {
		step: step as JobContext<z.ZodType>['step'],
		key: (name) => `${queue}:${job.id}:${checkStepName(queue, 'key', name)}`,
	};
}
