import type { z } from 'zod';
import { decodeData, decodeResult } from '../encode';
import type { ScheduleDefinition } from '../schedule/types';
import type { JobState, JobView, QueueDefinition } from '../types/queue';
import type { WorkerEvents } from '../worker/types';

/** One job as the local queue holds it: plain data, JSON as text like the stored form. */
export type LocalJob = {
	id: string;
	state: JobState;
	data: string;
	attempt: number;
	priority: number;
	seq: number;
	timeoutMs: number | undefined;
	group: string;
	error: { name: string; message: string } | undefined;
	added: number;
	runAt: number;
	finished: number | undefined;
	progress: number;
	result: string | undefined;
	steps: Map<string, string>;
	/** Set by `retry`: a debounce no longer joins a job that was failed and put back. */
	retried: boolean;
	/** Set while a handler runs; aborting it cancels, times out or closes the run. */
	abort: AbortController | undefined;
};

/** What a `finished` waiter is settled with. */
export type Waiter = {
	resolve(job: LocalJob): void;
	reject(error: Error): void;
};

export type LocalWorker = {
	readonly handler: (job: never) => unknown;
	readonly concurrency: number;
	running: number;
	closed: boolean;
	readonly listeners: {
		[E in keyof WorkerEvents]?: Set<(payload: WorkerEvents[E]) => unknown>;
	};
	readonly idle: Set<() => void>;
	/** Resolved when the last running job of a closing worker is done. */
	readonly drain: Set<() => void>;
	readonly active: Set<LocalJob>;
};

export type LocalSchedule = {
	def: ScheduleDefinition;
	origin: 'definition' | 'runtime';
	next: number;
};

/** Everything one local queue holds. Functions over it live beside this type. */
export type LocalState = {
	/** The clock; `Date.now` unless a spec steps its own. */
	readonly now: () => number;
	readonly definition: QueueDefinition<z.ZodType, z.ZodType | undefined>;
	readonly jobs: Map<string, LocalJob>;
	readonly workers: Set<LocalWorker>;
	readonly waiters: Map<string, Set<Waiter>>;
	readonly debounce: Map<string, string>;
	readonly throttle: Map<string, { id: string; until: number }>;
	readonly schedules: Map<string, LocalSchedule>;
	seq: number;
	paused: boolean;
	closed: boolean;
	timer: ReturnType<typeof setTimeout> | undefined;
};

export function newState(
	definition: QueueDefinition<z.ZodType, z.ZodType | undefined>,
	now: () => number = Date.now,
): LocalState {
	return {
		now,
		definition,
		jobs: new Map(),
		workers: new Set(),
		waiters: new Map(),
		debounce: new Map(),
		throttle: new Map(),
		schedules: new Map(),
		seq: 0,
		paused: false,
		closed: false,
		timer: undefined,
	};
}

/** The jobs in `state`, in the order a real queue lists them. */
export function inState(q: LocalState, state: JobState): LocalJob[] {
	const all = [...q.jobs.values()].filter((job) => job.state === state);
	switch (state) {
		case 'waiting':
			return all.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
		case 'delayed':
			return all.sort((a, b) => a.runAt - b.runAt || a.seq - b.seq);
		case 'active':
			return all.sort((a, b) => a.seq - b.seq);
		default:
			return all.sort(
				(a, b) => (b.finished ?? 0) - (a.finished ?? 0) || b.seq - a.seq,
			);
	}
}

/** A job as `get` and `list` show it. */
export function viewOf<S extends z.ZodType, R extends z.ZodType | undefined>(
	q: LocalState,
	job: LocalJob,
): JobView<S, R> {
	const { definition } = q;
	const data = decodeData(definition, job.data);
	const view: JobView<S, R> = {
		id: job.id,
		state: job.state,
		data: data.ok ? (data.data as z.output<S>) : undefined,
		attempt: job.attempt,
		attempts: definition.attempts,
		priority: job.priority,
		added: new Date(job.added),
		runAt: new Date(job.runAt),
		progress: job.progress,
	};
	if (job.error) view.error = { ...job.error };
	if (job.finished !== undefined) view.finished = new Date(job.finished);
	if (job.state === 'completed' && definition.result !== undefined) {
		const result = decodeResult(definition, job.result);
		if (result.ok) view.result = result.value as never;
	}
	if (job.group !== '') view.group = job.group;
	return view;
}
