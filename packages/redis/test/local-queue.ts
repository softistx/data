import { z } from 'zod';
import { defineQueue } from '../src/queue/definition/define-queue';
import { boundOf } from '../src/queue/local/bound';
import { pump, shutdown } from '../src/queue/local/engine';
import { seedSchedules } from '../src/queue/local/schedules';
import { newState } from '../src/queue/local/state';
import type { QueueDefinition } from '../src/queue/types/queue';

/** The instant a stepped queue starts at: 2023-11-14 22:13:20 UTC. */
export const START = 1_700_000_000_000;

/**
 * One local queue on a clock the spec moves: `advance(ms)` steps it and runs
 * what became due, so a delay, a backoff or a schedule is measured with no
 * wait. `state` is the queue's internals, for the specs that pin what it
 * forgets.
 */
export function stepped<S extends z.ZodType, R extends z.ZodType | undefined>(
	definition: QueueDefinition<S, R>,
) {
	let time = START;
	const state = newState(definition as never, () => time);
	seedSchedules(state);
	const queue = boundOf<S, R>(state);
	return {
		state,
		queue,
		now: () => time,
		advance(ms: number) {
			time += ms;
			pump(state);
		},
		close() {
			shutdown(state);
		},
	};
}

export const payload = z.object({ n: z.number() });

/** The definitions the local queue's specs run. */
export const queues = {
	plain: defineQueue({
		name: 'plain',
		schema: payload,
		result: z.object({ double: z.number() }),
		attempts: 3,
		backoff: { base: 1, max: 5 },
	}),
	ticks: defineQueue({
		name: 'ticks',
		schema: payload,
		schedules: { every: { every: '1s', data: { n: 7 } } },
	}),
	hourly: defineQueue({
		name: 'hourly',
		schema: payload,
		schedules: {
			top: { cron: '0 * * * *', timezone: 'UTC', data: { n: 1 } },
		},
	}),
	short: defineQueue({
		name: 'short',
		schema: payload,
		attempts: 2,
		backoff: { base: 1, max: 2 },
		timeout: '30ms',
	}),
	once: defineQueue({ name: 'once', schema: payload, attempts: 1 }),
	keep: defineQueue({ name: 'keep', schema: payload, keepCompleted: false }),
	fails: defineQueue({
		name: 'fails',
		schema: payload,
		attempts: 1,
		keepFailed: 1000,
	}),
	grouped: defineQueue({
		name: 'grouped',
		schema: payload,
		groups: { concurrency: 1 },
	}),
};
