import { describe, expect, test } from 'bun:test';
import { gate } from '../../../test/fixtures';
import { queues, stepped } from '../../../test/local-queue';
import { rejection } from '../../../test/rejection';
import { JobError } from '../../errors/job-error';
import { localQueues } from './local';

describe('local queue debounce and throttle', () => {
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

	test('a throttle window ends with the clock', async () => {
		const t = stepped(queues.plain);
		const first = await t.queue.add(
			{ n: 1 },
			{ throttle: { key: 'k', window: 100 } },
		);
		t.advance(99);
		const inside = await t.queue.add(
			{ n: 2 },
			{ throttle: { key: 'k', window: 100 } },
		);
		expect(inside.id).toBe(first.id);
		t.advance(1);
		expect(t.state.throttle.size).toBe(0);
		const after = await t.queue.add(
			{ n: 3 },
			{ throttle: { key: 'k', window: 100 } },
		);
		expect(after.deduplicated).toBe(false);
		expect(after.id).not.toBe(first.id);
		t.close();
	});

	test('a debounce does not join a job that is in backoff', async () => {
		const t = stepped(queues.plain);
		const worker = t.queue.work(() => {
			throw new JobError('x', { retryIn: 1000 });
		});
		const first = await t.queue.add(
			{ n: 1 },
			{ debounce: { key: 'k', wait: 10 } },
		);
		t.advance(10);
		await worker.idle();
		const held = await t.queue.get(first.id);
		expect(held).toMatchObject({ state: 'delayed', attempt: 1 });
		const again = await t.queue.add(
			{ n: 2 },
			{ debounce: { key: 'k', wait: 10 } },
		);
		expect(again.deduplicated).toBe(false);
		expect(again.id).not.toBe(first.id);
		expect((await t.queue.get(first.id))?.data).toEqual({ n: 1 });
		t.close();
	});

	test('a debounce does not join a job that retry() put back', async () => {
		const t = stepped(queues.once);
		let fail = true;
		const worker = t.queue.work(() => {
			if (fail) throw new Error('x');
		});
		const first = await t.queue.add(
			{ n: 1 },
			{ debounce: { key: 'k', wait: 10 } },
		);
		t.advance(10);
		await worker.idle();
		fail = false;
		await t.queue.pause();
		await t.queue.retry(first.id);
		expect(t.state.jobs.get(first.id)).toMatchObject({
			state: 'waiting',
			retried: true,
		});
		const again = await t.queue.add(
			{ n: 2 },
			{ debounce: { key: 'k', wait: 10 } },
		);
		expect(again.deduplicated).toBe(false);
		expect(again.id).not.toBe(first.id);
		t.close();
	});

	test('a debounce key stays while its job runs and goes when it completes', async () => {
		const t = stepped(queues.plain);
		const started = gate();
		const release = gate();
		const worker = t.queue.work(async () => {
			started.open();
			await release.opened;
			return { double: 0 };
		});
		const first = await t.queue.add(
			{ n: 1 },
			{ debounce: { key: 'k', wait: 10 } },
		);
		t.advance(10);
		await started.opened;
		expect(t.state.debounce.size).toBe(1);
		const second = await t.queue.add(
			{ n: 2 },
			{ debounce: { key: 'k', wait: 10 } },
		);
		expect(second.id).not.toBe(first.id);
		release.open();
		await worker.idle();
		expect(t.state.debounce.get('k')).toBe(second.id);
		await t.queue.remove(second.id);
		t.advance(0);
		expect(t.state.debounce.size).toBe(0);
		t.close();
	});

	test('a finished that timed out leaves no waiter behind', async () => {
		const t = stepped(queues.plain);
		const handle = await t.queue.add({ n: 1 });
		const error = await rejection(handle.finished({ timeout: 5 }));
		expect(error).toMatchObject({ code: 'WAIT_TIMEOUT' });
		expect(t.state.waiters.size).toBe(0);
		t.close();
	});
});
