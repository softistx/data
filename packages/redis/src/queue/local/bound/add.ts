import { QueueError } from '../../../errors/queue-error';
import type { resolveAdd } from '../../binding/resolve-add';
import { insert, pump } from '../engine';
import type { LocalState } from '../state';

/** An `add` whose options are resolved and whose payload is encoded. */
export type Encoded = { options: ReturnType<typeof resolveAdd>; data: string };

export function refuseClosed(q: LocalState, call: string): void {
	if (!q.closed) return;
	const name = q.definition.name;
	throw new QueueError(
		'CLOSED',
		name,
		`${call} on "${name}": these local queues were closed`,
	);
}

/** Adds one checked job and answers its id and whether it was already there. */
export function addOne(
	q: LocalState,
	{ options, data }: Encoded,
): { id: string; deduplicated: boolean } {
	const now = q.now();
	const { dedupe, id } = options;
	if (dedupe.mode === 't') {
		const held = q.throttle.get(dedupe.key);
		if (held && held.until > now) return { id: held.id, deduplicated: true };
		q.throttle.delete(dedupe.key);
	}
	if (dedupe.mode === 'd') {
		const held = q.jobs.get(q.debounce.get(dedupe.key) ?? '');
		// Only a job that has not started yet: one in backoff, or put back by
		// `retry`, has run, and a new payload is a new job.
		if (
			held &&
			(held.state === 'waiting' || held.state === 'delayed') &&
			held.attempt === 0 &&
			!held.retried
		) {
			held.data = data;
			held.runAt = now + dedupe.waitMs;
			held.state = 'delayed';
			pump(q);
			return { id: held.id, deduplicated: true };
		}
	}
	if (q.jobs.has(id)) return { id, deduplicated: true };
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
