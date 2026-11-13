import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { JobError } from '../../errors/job-error';
import { QueueError } from '../../errors/queue-error';
import { defineQueue } from '../definition/define-queue';
import { localQueues } from './local';

const payload = z.object({ n: z.number() });

const queues = {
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
	short: defineQueue({
		name: 'short',
		schema: payload,
		attempts: 2,
		backoff: { base: 1, max: 2 },
		timeout: '30ms',
	}),
	keep: defineQueue({
		name: 'keep',
		schema: payload,
		keepCompleted: false,
	}),
};

const rejection = async (promise: Promise<unknown>) => {
	try {
		await promise;
	} catch (error) {
		return error;
	}
	throw new Error('expected a rejection');
};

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

	test('delay holds a job until it is due; priority orders the rest', async () => {
		const local = localQueues({ queues });
		const order: number[] = [];
		await local.queues.plain.add({ n: 1 }, { delay: 40 });
		await local.queues.plain.add({ n: 2 }, { priority: 5 });
		await local.queues.plain.add({ n: 3 }, { priority: 1 });
		expect((await local.queues.plain.counts()).delayed).toBe(1);
		const worker = local.queues.plain.work(({ data }) => {
			order.push(data.n);
			return { double: 0 };
		});
		await Bun.sleep(100);
		await worker.idle();
		expect(order).toEqual([3, 2, 1]);
		await local.close();
	});

	test('a failing job is retried with backoff, then fails for good', async () => {
		const local = localQueues({ queues });
		let runs = 0;
		const events: string[] = [];
		const worker = local.queues.plain.work(() => {
			runs += 1;
			throw new Error('boom');
		});
		worker.on('retrying', ({ attempt }) => events.push(`retrying ${attempt}`));
		worker.on('failed', ({ attempt }) => events.push(`failed ${attempt}`));
		const handle = await local.queues.plain.add({ n: 1 });
		const error = (await rejection(handle.finished())) as QueueError;
		expect(error.code).toBe('FAILED');
		expect(error.lastError).toEqual({ name: 'Error', message: 'boom' });
		expect(runs).toBe(3);
		expect(events).toEqual(['retrying 1', 'retrying 2', 'failed 3']);
		await local.close();
	});

	test('a JobError with retry false fails at once; retryIn sets the wait', async () => {
		const local = localQueues({ queues });
		let runs = 0;
		local.queues.plain.work(({ data }) => {
			runs += 1;
			throw data.n === 1
				? new JobError('no', { retry: false })
				: new JobError('later', { retryIn: 1 });
		});
		const stop = await local.queues.plain.add({ n: 1 });
		await rejection(stop.finished());
		expect(runs).toBe(1);
		const later = await local.queues.plain.add({ n: 2 });
		await rejection(later.finished());
		expect(runs).toBe(4);
		await local.close();
	});

	test('retry puts a failed job back and it runs again', async () => {
		const local = localQueues({ queues });
		let fail = true;
		local.queues.short.work(() => {
			if (fail) throw new JobError('x', { retry: false });
		});
		const handle = await local.queues.short.add({ n: 1 });
		await rejection(handle.finished());
		fail = false;
		await local.queues.short.retry(handle.id);
		await handle.finished();
		expect((await local.queues.short.get(handle.id))?.state).toBe('completed');
		await local.close();
	});

	test('a run past its timeout is aborted and counted as a failed attempt', async () => {
		const local = localQueues({ queues });
		let aborted = 0;
		const worker = local.queues.short.work(({ signal }) => {
			signal.addEventListener('abort', () => {
				aborted += 1;
			});
			return new Promise(() => {});
		});
		const handle = await local.queues.short.add({ n: 1 });
		const error = (await rejection(handle.finished())) as QueueError;
		expect(error.code).toBe('FAILED');
		expect(error.lastError?.name).toBe('TIMEOUT');
		expect(aborted).toBe(2);
		await worker.close();
		await local.close();
	});

	test('steps survive a retry and key is stable', async () => {
		const local = localQueues({ queues });
		let stepRuns = 0;
		const keys = new Set<string>();
		local.queues.plain.work(async (job) => {
			keys.add(job.key('mail'));
			const value = await job.step('compute', () => {
				stepRuns += 1;
				return job.data.n + 1;
			});
			if (job.attempt === 1) throw new Error('once');
			return { double: value };
		});
		const handle = await local.queues.plain.add({ n: 1 });
		expect(await handle.finished()).toEqual({ double: 2 });
		expect(stepRuns).toBe(1);
		expect([...keys]).toEqual([`plain:${handle.id}:mail`]);
		await local.close();
	});

	test('cancel removes a waiting job and aborts a running one', async () => {
		const local = localQueues({ queues });
		const waiting = await local.queues.plain.add({ n: 1 });
		expect(await waiting.cancel()).toBe(true);
		expect(await local.queues.plain.get(waiting.id)).toBeUndefined();
		let signal: AbortSignal | undefined;
		const worker = local.queues.plain.work((job) => {
			signal = job.signal;
			return new Promise(() => {});
		});
		const events: string[] = [];
		worker.on('canceled', ({ id }) => events.push(id));
		const running = await local.queues.plain.add({ n: 2 });
		await Bun.sleep(5);
		const pending = rejection(running.finished());
		expect(await local.queues.plain.cancel(running.id)).toBe(true);
		expect(((await pending) as QueueError).code).toBe('CANCELED');
		expect(signal?.aborted).toBe(true);
		await Bun.sleep(5);
		expect(events).toEqual([running.id]);
		expect(await local.queues.plain.cancel(running.id)).toBe(false);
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

	test('debounce collapses adds into one job; throttle drops them', async () => {
		const local = localQueues({ queues });
		const a = await local.queues.plain.add(
			{ n: 1 },
			{ debounce: { key: 'k', wait: 50 } },
		);
		const b = await local.queues.plain.add(
			{ n: 2 },
			{ debounce: { key: 'k', wait: 50 } },
		);
		expect(b.id).toBe(a.id);
		expect(b.deduplicated).toBe(true);
		expect((await local.queues.plain.get(a.id))?.data).toEqual({ n: 2 });
		const t = await local.queues.plain.add(
			{ n: 3 },
			{ throttle: { key: 't', window: 1000 } },
		);
		const u = await local.queues.plain.add(
			{ n: 4 },
			{ throttle: { key: 't', window: 1000 } },
		);
		expect(u.id).toBe(t.id);
		expect(u.deduplicated).toBe(true);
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

	test('a static schedule adds its occurrences while a worker is open', async () => {
		const local = localQueues({ queues });
		const seen: { id: string; n: number }[] = [];
		const listed = await local.queues.ticks.schedules.list();
		expect(listed.map((s) => [s.id, s.every, s.origin])).toEqual([
			['every', 1000, 'definition'],
		]);
		const worker = local.queues.ticks.work(({ id, data }) => {
			seen.push({ id, n: data.n });
		});
		await Bun.sleep(1300);
		expect(seen.length).toBe(1);
		expect(seen[0]?.id).toMatch(/^schedule:every:\d+$/);
		expect(seen[0]?.n).toBe(7);
		await worker.close();
		await local.close();
	});

	test('runtime schedules: upsert, list, remove; the definition is protected', async () => {
		const local = localQueues({ queues });
		const { schedules } = local.queues.plain;
		await schedules.upsert('daily', {
			cron: '30 18 * * *',
			timezone: 'Europe/Paris',
			data: { n: 1 },
		});
		const [view] = await schedules.list();
		expect(view?.id).toBe('daily');
		expect(view?.cron).toBe('30 18 * * *');
		expect(view?.timezone).toBe('Europe/Paris');
		expect(view?.origin).toBe('runtime');
		expect(view?.next.getTime()).toBeGreaterThan(Date.now());
		await schedules.remove('daily');
		expect(await schedules.list()).toEqual([]);
		expect(
			((await rejection(schedules.remove('daily'))) as QueueError).code,
		).toBe('NOT_FOUND');
		const ticks = local.queues.ticks.schedules;
		expect(await rejection(ticks.remove('every'))).toBeInstanceOf(TypeError);
		await local.close();
	});

	test('close refuses later calls and rejects a waiting finished', async () => {
		const local = localQueues({ queues });
		const handle = await local.queues.plain.add({ n: 1 });
		const waiting = rejection(handle.finished());
		await local.close();
		expect(((await waiting) as QueueError).code).toBe('CLOSED');
		expect(
			((await rejection(local.queues.plain.add({ n: 1 }))) as QueueError).code,
		).toBe('CLOSED');
		expect(() => local.queues.plain.work(() => ({ double: 0 }))).toThrow(
			QueueError,
		);
		await local.close();
	});

	test('a finished timeout rejects with WAIT_TIMEOUT', async () => {
		const local = localQueues({ queues });
		const handle = await local.queues.plain.add({ n: 1 });
		const error = (await rejection(
			handle.finished({ timeout: 10 }),
		)) as QueueError;
		expect(error.code).toBe('WAIT_TIMEOUT');
		await local.close();
	});
});
