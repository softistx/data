import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { gate } from '../../../test/fixtures';
import { payload, queues, stepped } from '../../../test/local-queue';
import { rejection } from '../../../test/rejection';
import { QueueError } from '../../errors/queue-error';
import { defineQueue } from '../definition/define-queue';
import { localQueues } from './local';

describe('local queues', () => {
	test('a job runs through a worker and finished gives its result', async () => {
		const local = localQueues({ queues });
		const worker = local.queues.plain.work(({ data }) => ({
			double: data.n * 2,
		}));
		const handle = await local.queues.plain.add({ n: 21 });
		expect(await handle.finished()).toEqual({ double: 42 });
		const view = await local.queues.plain.get(handle.id);
		expect(view?.state).toBe('completed');
		expect(view?.result).toEqual({ double: 42 });
		await worker.close();
		await local.close();
	});

	test('the schema refuses a bad payload before anything is stored', async () => {
		const local = localQueues({ queues });
		const error = await rejection(local.queues.plain.add({ n: 'x' } as never));
		expect(error).toBeInstanceOf(QueueError);
		expect((error as QueueError).code).toBe('INVALID');
		expect((await local.queues.plain.counts()).waiting).toBe(0);
		await local.close();
	});

	test('an id adds once; the second add is deduplicated', async () => {
		const local = localQueues({ queues });
		const first = await local.queues.plain.add({ n: 1 }, { id: 'a' });
		const second = await local.queues.plain.add({ n: 2 }, { id: 'a' });
		expect(first.deduplicated).toBe(false);
		expect(second.deduplicated).toBe(true);
		expect((await local.queues.plain.get('a'))?.data).toEqual({ n: 1 });
		await local.close();
	});

	test('addMany adds each job and answers a handle per item', async () => {
		const local = localQueues({ queues });
		const handles = await local.queues.plain.addMany([
			{ data: { n: 1 }, options: { id: 'x' } },
			{ data: { n: 2 }, options: { id: 'x' } },
			{ data: { n: 3 } },
		]);
		expect(handles.map((h) => h.deduplicated)).toEqual([false, true, false]);
		expect((await local.queues.plain.counts()).waiting).toBe(2);
		await local.close();
	});

	test('delay and at hold a job until the clock reaches it; priority orders the rest', async () => {
		const t = stepped(queues.plain);
		const order: number[] = [];
		await t.queue.add({ n: 1 }, { delay: 40 });
		await t.queue.add({ n: 4 }, { at: new Date(t.now() + 90) });
		await t.queue.add({ n: 2 }, { priority: 5 });
		await t.queue.add({ n: 3 }, { priority: 1 });
		expect((await t.queue.counts()).delayed).toBe(2);
		const worker = t.queue.work(({ data }) => {
			order.push(data.n);
			return { double: 0 };
		});
		await worker.idle();
		expect(order).toEqual([3, 2]);
		t.advance(40);
		await worker.idle();
		expect(order).toEqual([3, 2, 1]);
		t.advance(50);
		await worker.idle();
		expect(order).toEqual([3, 2, 1, 4]);
		t.close();
	});

	test('list orders waiting jobs by priority then age and pages them', async () => {
		const t = stepped(queues.plain);
		await t.queue.add({ n: 1 }, { id: 'a', priority: 3 });
		await t.queue.add({ n: 2 }, { id: 'b', priority: 1 });
		await t.queue.add({ n: 3 }, { id: 'c', priority: 2 });
		await t.queue.add({ n: 4 }, { id: 'd', priority: 2 });
		const ids = async (page?: { offset?: number; limit?: number }) =>
			(await t.queue.list('waiting', page)).map((job) => job.id);
		expect(await ids()).toEqual(['b', 'c', 'd', 'a']);
		expect(await ids({ offset: 1, limit: 2 })).toEqual(['c', 'd']);
		expect(
			await rejection(t.queue.list('waiting', { limit: 0 })),
		).toBeInstanceOf(TypeError);
		expect(
			await rejection(t.queue.list('waiting', { offset: -1 })),
		).toBeInstanceOf(TypeError);
		t.close();
	});

	test('cancel removes a waiting job and aborts a running one', async () => {
		const local = localQueues({ queues });
		const waiting = await local.queues.plain.add({ n: 1 });
		expect(await waiting.cancel()).toBe(true);
		expect(await local.queues.plain.get(waiting.id)).toBeUndefined();
		const started = gate();
		const told = gate();
		let signal: AbortSignal | undefined;
		const worker = local.queues.plain.work((job) => {
			signal = job.signal;
			started.open();
			return new Promise(() => {});
		});
		const events: string[] = [];
		worker.on('canceled', ({ id }) => {
			events.push(id);
			told.open();
		});
		const running = await local.queues.plain.add({ n: 2 });
		await started.opened;
		const pending = rejection(running.finished());
		expect(await local.queues.plain.cancel(running.id)).toBe(true);
		expect(((await pending) as QueueError).code).toBe('CANCELED');
		expect(signal?.aborted).toBe(true);
		await told.opened;
		expect(events).toEqual([running.id]);
		expect(await local.queues.plain.cancel(running.id)).toBe(false);
		await local.close();
	});

	test('remove refuses a running job and an unknown one, and drops a waiting one', async () => {
		const local = localQueues({ queues });
		const started = gate();
		const release = gate();
		const worker = local.queues.plain.work(async () => {
			started.open();
			await release.opened;
			return { double: 0 };
		});
		const running = await local.queues.plain.add({ n: 1 });
		await started.opened;
		const active = (await rejection(
			local.queues.plain.remove(running.id),
		)) as QueueError;
		expect(active.code).toBe('ACTIVE');
		const unknown = (await rejection(
			local.queues.plain.remove('nope'),
		)) as QueueError;
		expect(unknown.code).toBe('NOT_FOUND');
		const waiting = await local.queues.plain.add({ n: 2 });
		const waited = rejection(waiting.finished());
		await local.queues.plain.remove(waiting.id);
		expect(((await waited) as QueueError).code).toBe('NOT_FOUND');
		expect(await local.queues.plain.get(waiting.id)).toBeUndefined();
		release.open();
		await worker.idle();
		await local.close();
	});

	test('pause stops claiming and resume restarts it', async () => {
		const local = localQueues({ queues });
		await local.queues.plain.pause();
		await local.queues.plain.add({ n: 1 });
		const worker = local.queues.plain.work(() => ({ double: 0 }));
		await worker.idle();
		expect((await local.queues.plain.counts()).waiting).toBe(1);
		await local.queues.plain.resume();
		await worker.idle();
		expect((await local.queues.plain.counts()).completed).toBe(1);
		await local.close();
	});

	test('keepCompleted false removes a job as it completes', async () => {
		const local = localQueues({ queues });
		local.queues.keep.work(() => {});
		const handle = await local.queues.keep.add({ n: 1 });
		await handle.finished();
		expect(await local.queues.keep.get(handle.id)).toBeUndefined();
		await local.close();
	});

	test('a failed job past keepFailed goes while a worker is there, with no other job finishing', async () => {
		const t = stepped(queues.fails);
		const worker = t.queue.work(() => {
			throw new Error('x');
		});
		await t.queue.add({ n: 1 }, { id: 'old' });
		await worker.idle();
		t.advance(999);
		expect((await t.queue.get('old'))?.state).toBe('failed');
		t.advance(1);
		expect(await t.queue.get('old')).toBeUndefined();
		t.close();
	});

	test('a failed job past keepFailed stays while no worker runs, and goes when one starts', async () => {
		const t = stepped(queues.fails);
		const worker = t.queue.work(() => {
			throw new Error('x');
		});
		await t.queue.add({ n: 1 }, { id: 'old' });
		await worker.idle();
		await worker.close();
		t.advance(5000);
		expect((await t.queue.get('old'))?.state).toBe('failed');
		t.queue.work(() => {});
		expect(await t.queue.get('old')).toBeUndefined();
		t.close();
	});

	test('the timer alone drops a completed job past its age', async () => {
		const local = localQueues({
			queues: {
				brief: defineQueue({
					name: 'brief',
					schema: z.object({ n: z.number() }),
					keepCompleted: { age: 50 },
				}),
			},
		});
		local.queues.brief.work(() => {});
		const handle = await local.queues.brief.add({ n: 1 });
		await handle.finished();
		expect((await local.queues.brief.get(handle.id))?.state).toBe('completed');
		const deadline = Date.now() + 2000;
		while (
			Date.now() < deadline &&
			(await local.queues.brief.get(handle.id)) !== undefined
		) {
			await Bun.sleep(10);
		}
		expect(await local.queues.brief.get(handle.id)).toBeUndefined();
		await local.close();
	});

	test('a group runs one job at a time under its cap, other groups beside it', async () => {
		const t = stepped(queues.grouped);
		const started = new Map<string, ReturnType<typeof gate>>();
		const release = new Map<string, ReturnType<typeof gate>>();
		for (const id of ['a1', 'a2', 'b1']) {
			started.set(id, gate());
			release.set(id, gate());
		}
		const worker = t.queue.work(
			async ({ id }) => {
				started.get(id)?.open();
				await release.get(id)?.opened;
			},
			{ concurrency: 3 },
		);
		await t.queue.add({ n: 1 }, { id: 'a1', group: 'a' });
		await t.queue.add({ n: 2 }, { id: 'a2', group: 'a' });
		await t.queue.add({ n: 3 }, { id: 'b1', group: 'b' });
		await started.get('a1')?.opened;
		await started.get('b1')?.opened;
		expect(await t.queue.counts()).toMatchObject({ active: 2, waiting: 1 });
		release.get('a1')?.open();
		await started.get('a2')?.opened;
		release.get('a2')?.open();
		release.get('b1')?.open();
		await worker.idle();
		expect((await t.queue.counts()).completed).toBe(3);
		t.close();
	});

	test('two exports with one definition name are refused', () => {
		const twin = defineQueue({ name: 'twin', schema: payload });
		expect(() => localQueues({ queues: { one: twin, two: twin } })).toThrow(
			/twice.*They would be one queue/,
		);
		const other = defineQueue({ name: 'twin', schema: z.string() });
		expect(() => localQueues({ queues: { one: twin, two: other } })).toThrow(
			TypeError,
		);
	});

	test('a job leaving backoff or retried queues behind the ones waiting', async () => {
		const t = stepped(queues.once);
		await t.queue.add({ n: 1 }, { id: 'later', delay: 10 });
		await t.queue.add({ n: 2 }, { id: 'now' });
		t.advance(10);
		expect((await t.queue.list('waiting')).map((j) => j.id)).toEqual([
			'now',
			'later',
		]);
		const worker = t.queue.work(() => {
			throw new Error('x');
		});
		await worker.idle();
		await worker.close();
		await t.queue.add({ n: 3 }, { id: 'fresh' });
		await t.queue.retry('now');
		expect((await t.queue.list('waiting')).map((j) => j.id)).toEqual([
			'fresh',
			'now',
		]);
		t.close();
	});
});
