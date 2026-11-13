import type { z } from 'zod';
import { QueueError } from '../../errors/queue-error';
import { decodeData } from '../encode';
import {
	firstNext,
	ID_RULE,
	isScheduleId,
	resolveSchedule,
} from '../schedule/define';
import { nextAfter, nextEvery } from '../schedule/next';
import type {
	QueueSchedules,
	ScheduleDefinition,
	ScheduleView,
} from '../schedule/types';
import { insert, pump } from './engine';
import type { LocalState } from './state';

/** The definition's schedules, first occurrence computed now. */
export function seedSchedules(q: LocalState): void {
	const now = q.now();
	for (const def of q.definition.schedules) {
		q.schedules.set(def.id, {
			def,
			origin: 'definition',
			next: firstNext(def, now),
		});
	}
}

export function nextScheduleAt(q: LocalState): number {
	let at = Number.POSITIVE_INFINITY;
	for (const schedule of q.schedules.values()) at = Math.min(at, schedule.next);
	return at;
}

/** Adds the occurrence of every schedule that is due, as `schedule:<id>:<due ms>`, and moves it on. */
export function dueSchedules(q: LocalState, now: number): void {
	for (const schedule of q.schedules.values()) {
		const { def } = schedule;
		if (schedule.next > now) continue;
		const due = schedule.next;
		const id = `schedule:${def.id}:${due}`;
		if (!q.jobs.has(id)) {
			insert(q, {
				id,
				data: def.data,
				priority: 0,
				runAt: due,
				timeoutMs: undefined,
				group: '',
			});
		}
		schedule.next =
			def.kind === 'cron'
				? nextAfter(def.cron, def.timezone, Math.max(now, due))
				: nextEvery(due, def.everyMs, now);
	}
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

function ownedByDefinition(call: string, queue: string, id: string): TypeError {
	return new TypeError(
		`${call} on "${queue}": "${id}" belongs to the definition; change it in defineQueue`,
	);
}

/** The schedules by next due time, a page of them. */
function listSchedules<S extends z.ZodType>(
	q: LocalState,
	page?: { offset?: number; limit?: number },
): ScheduleView<S>[] {
	const name = q.definition.name;
	const offset = page?.offset ?? 0;
	const limit = page?.limit ?? DEFAULT_LIMIT;
	if (!Number.isInteger(offset) || offset < 0) {
		throw new TypeError(
			`schedules.list on "${name}": offset is a whole number from 0`,
		);
	}
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
		throw new TypeError(
			`schedules.list on "${name}": limit is a whole number from 1 to ${MAX_LIMIT}`,
		);
	}
	return [...q.schedules.values()]
		.sort((a, b) => a.next - b.next)
		.slice(offset, offset + limit)
		.map(({ def, origin, next }): ScheduleView<S> => {
			const read = decodeData(q.definition, def.data);
			const view: ScheduleView<S> = {
				id: def.id,
				data: read.ok ? (read.data as z.output<S>) : undefined,
				origin,
				next: new Date(next),
			};
			if (def.kind === 'cron') {
				view.cron = def.spec;
				view.timezone = def.timezone;
			} else view.every = def.everyMs;
			return view;
		});
}

/** The `schedules` of a local queue: the same calls and refusals as a bound one. */
export function scheduleSurface<S extends z.ZodType>(
	q: LocalState,
): QueueSchedules<S> {
	const name = q.definition.name;
	return {
		async upsert(id, schedule) {
			const call = 'schedules.upsert';
			const resolved: ScheduleDefinition = resolveSchedule(
				id,
				schedule,
				q.definition.schema,
				`${call} on "${name}":`,
				name,
			);
			if (q.schedules.get(id)?.origin === 'definition') {
				throw ownedByDefinition(call, name, id);
			}
			q.schedules.set(id, {
				def: resolved,
				origin: 'runtime',
				next: firstNext(resolved, q.now()),
			});
			pump(q);
		},
		async remove(id) {
			const call = 'schedules.remove';
			if (!isScheduleId(id)) {
				throw new TypeError(
					`${call} on "${name}": a schedule id is ${ID_RULE}`,
				);
			}
			const held = q.schedules.get(id);
			if (held?.origin === 'definition')
				throw ownedByDefinition(call, name, id);
			if (held === undefined) {
				throw new QueueError(
					'NOT_FOUND',
					name,
					`${call} on "${name}": no schedule "${id}"`,
				);
			}
			q.schedules.delete(id);
			pump(q);
		},
		async list(page) {
			return listSchedules<S>(q, page);
		},
	};
}
