import { refuseClash } from '../../wiring/config/checks';
import { isQueue, wiredOf } from '../../wiring/config/kinds';
import type { QueueScope } from '../../wiring/scope-types';
import { boundOf } from './bound';
import { shutdown } from './engine';
import { seedSchedules } from './schedules';
import { newState } from './state';

/** What `localQueues` gives back: the bound queues, and one `close`. */
export interface LocalQueues<Qu> {
	/** The same surface a Redis's `queues` has: `add`, `work`, `get`, `list`, `schedules`, … */
	readonly queues: QueueScope<Qu>;
	/**
	 * Stops every worker (its running jobs are aborted at once), the timers
	 * and the schedules, and rejects the `finished` still waiting with
	 * `CLOSED`. A later `add` or `work` is refused with `CLOSED`. Idempotent.
	 */
	close(): Promise<void>;
}

/**
 * Binds queue definitions to a scheduler inside this process: no Redis, no
 * client, no connection. For a development run, a spec or a single-process
 * app, where the same `defineQueue` definitions, workers and `schedules`
 * should run without a server. Jobs live in memory and are lost with the
 * process; only this process works them.
 *
 * ```ts
 * import * as queues from './queues';
 *
 * const local = localQueues({ queues });
 * local.queues.mails.work(async (job) => send(job.data));
 * await local.queues.mails.add({ to: 'ada@example.com' });
 * ```
 *
 * A payload is checked against the schema on `add` and again when a worker
 * takes it; attempts, backoff, `JobError`, timeouts, steps, `id` dedupe,
 * `debounce`, `throttle`, priorities, delays, pause, cancel, `finished` and
 * the static and runtime `schedules` (`every`, `cron` with `timezone`) work
 * as with Redis. A definition's `rateLimit` is not applied, groups only keep
 * their per-group `concurrency` cap, and a schedule fires only while a worker
 * is open. Nothing is shared with another process.
 */
export function localQueues<Qu extends object>(options: {
	queues: Qu;
}): LocalQueues<Qu> {
	const states: ReturnType<typeof newState>[] = [];
	const bound: Record<string, unknown> = {};
	const wired = wiredOf(options.queues, isQueue);
	// Two exports with one definition name are refused, as `defineRedis` does.
	refuseClash('localQueues', [['queue', wired]], 'They would be one queue.');
	for (const [name, value] of wired) {
		const state = newState(value);
		seedSchedules(state);
		states.push(state);
		bound[name] = boundOf(state);
	}
	return {
		queues: Object.freeze(bound) as QueueScope<Qu>,
		async close() {
			for (const state of states) shutdown(state);
		},
	};
}
