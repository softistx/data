import type { z } from 'zod';
import { enqueueBound } from '../../binding/enqueue-bound';
import { resolveAdd } from '../../binding/resolve-add';
import { encodeData } from '../../encode';
import type { AddOptions, BoundQueue } from '../../types/queue';
import { resolveWork } from '../../worker/worker';
import { scheduleSurface } from '../schedules';
import type { LocalState } from '../state';
import { startLocalWorker } from '../worker';
import { addOne, type Encoded, refuseClosed } from './add';
import * as admin from './admin';
import { handleOf } from './handle';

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
	const cancel = async (id: string) => admin.cancel(q, id);
	const handle = (added: { id: string; deduplicated: boolean }) =>
		handleOf<R>(q, cancel, added.id, added.deduplicated);
	return {
		definition: definition as never,
		prefix: undefined,
		async add(data, options) {
			refuseClosed(q, 'add');
			// Checked as on Redis; memory has no wait to bound.
			enqueueBound('add', name, options?.enqueueTimeoutMs, undefined);
			return handle(addOne(q, encode(data, options, 'add')));
		},
		async addMany(items, options) {
			refuseClosed(q, 'addMany');
			enqueueBound('addMany', name, options?.enqueueTimeoutMs, undefined);
			const encoded = items.map((item) =>
				encode(item.data, item.options, 'addMany'),
			);
			return encoded.map((job) => handle(addOne(q, job)));
		},
		work(handler, options) {
			const { concurrency } = resolveWork(options, name);
			return startLocalWorker(q, handler as never, concurrency);
		},
		get: async (id) => admin.get<S, R>(q, id),
		list: async (state, page) => admin.list<S, R>(q, state, page),
		counts: async () => admin.counts(q),
		pause: async () => admin.pause(q),
		resume: async () => admin.resume(q),
		retry: async (id, options) => admin.retry(q, id, options),
		remove: async (id) => admin.remove(q, id),
		cancel,
		schedules: scheduleSurface<S>(q),
	};
}
