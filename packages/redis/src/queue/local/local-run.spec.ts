import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { queues, stepped } from '../../../test/local-queue';
import { rejection } from '../../../test/rejection';
import { JobError } from '../../errors/job-error';
import type { QueueError } from '../../errors/queue-error';
import { defineQueue } from '../definition/define-queue';
import { localQueues } from './local';

const stringy = defineQueue({
	name: 'stringy',
	schema: z.object({ n: z.number() }),
	attempts: 3,
	backoff: { base: 1, max: 2 },
});

describe('local queue runs', () => {
	test('a failing job is retried with backoff, then fails for good', async () => {
		const local = localQueues({ queues });
		let runs = 0;
		const events: string[] = [];
		const worker = local.queues.plain.work(() => {
			runs += 1;
			throw new Error('boom');
		});
		const told: { delay: number; error: unknown }[] = [];
		worker.on('retrying', ({ attempt, delay, error }) => {
			told.push({ delay, error });
			events.push(`retrying ${attempt}`);
		});
		worker.on('failed', ({ attempt }) => events.push(`failed ${attempt}`));
		const handle = await local.queues.plain.add({ n: 1 });
		const error = (await rejection(handle.finished())) as QueueError;
		expect(error.code).toBe('FAILED');
		expect(error.lastError).toEqual({ name: 'Error', message: 'boom' });
		expect(runs).toBe(3);
		expect(events).toEqual(['retrying 1', 'retrying 2', 'failed 3']);
		expect(told.map((t) => t.error)).toEqual([
			{ name: 'Error', message: 'boom' },
			{ name: 'Error', message: 'boom' },
		]);
		for (const { delay } of told) expect(delay).toBeGreaterThanOrEqual(0);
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

	test('a retry waits for the clock; retry() puts a failed job back', async () => {
		const t = stepped(queues.plain);
		let runs = 0;
		const worker = t.queue.work(() => {
			runs += 1;
			throw new JobError('x', { retryIn: 50 });
		});
		const handle = await t.queue.add({ n: 1 });
		await worker.idle();
		expect(runs).toBe(1);
		expect((await t.queue.counts()).delayed).toBe(1);
		t.advance(49);
		await worker.idle();
		expect(runs).toBe(1);
		t.advance(1);
		await worker.idle();
		expect(runs).toBe(2);
		t.advance(50);
		await worker.idle();
		expect(runs).toBe(3);
		expect((await t.queue.get(handle.id))?.state).toBe('failed');
		await t.queue.retry(handle.id);
		await worker.idle();
		expect(runs).toBe(4);
		t.close();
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

	test('a result the result schema refuses fails the job without a retry', async () => {
		const local = localQueues({ queues });
		let runs = 0;
		local.queues.plain.work(() => {
			runs += 1;
			return { double: 'x' } as never;
		});
		const handle = await local.queues.plain.add({ n: 1 });
		const error = (await rejection(handle.finished())) as QueueError;
		expect(error.code).toBe('FAILED');
		expect(error.lastError?.message).toContain('result');
		expect(runs).toBe(1);
		await local.close();
	});

	test('a step value the step schema refuses fails the job without a retry', async () => {
		const local = localQueues({ queues });
		let runs = 0;
		local.queues.plain.work(async (job) => {
			runs += 1;
			await job.step('s', () => 'text' as never, { schema: z.number() });
			return { double: 0 };
		});
		const handle = await local.queues.plain.add({ n: 1 });
		const error = (await rejection(handle.finished())) as QueueError;
		expect(error.code).toBe('FAILED');
		expect(error.lastError?.message).toContain('INVALID');
		expect(runs).toBe(1);
		await local.close();
	});

	test('a stored step the schema now refuses fails the next attempt', async () => {
		const local = localQueues({ queues: { stringy } });
		let runs = 0;
		local.queues.stringy.work(async (job) => {
			runs += 1;
			if (job.attempt === 1) {
				await job.step('s', () => 'text', { schema: z.string() });
				throw new Error('again');
			}
			await job.step('s', () => 1, { schema: z.number() });
		});
		const handle = await local.queues.stringy.add({ n: 1 });
		const error = (await rejection(handle.finished())) as QueueError;
		expect(error.lastError?.message).toContain('INVALID');
		expect(runs).toBe(2);
		await local.close();
	});

	test('progress is stored and told to the listeners', async () => {
		const local = localQueues({ queues });
		const seen: number[] = [];
		const worker = local.queues.plain.work(async (job) => {
			await job.progress(40);
			return { double: 0 };
		});
		worker.on('progress', ({ progress }) => seen.push(progress));
		const handle = await local.queues.plain.add({ n: 1 });
		await handle.finished();
		expect(seen).toEqual([40]);
		expect((await local.queues.plain.get(handle.id))?.progress).toBe(40);
		await local.close();
	});
});
