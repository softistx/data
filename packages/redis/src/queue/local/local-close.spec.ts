import { describe, expect, test } from 'bun:test';
import { gate } from '../../../test/fixtures';
import { queues, stepped } from '../../../test/local-queue';
import { rejection } from '../../../test/rejection';
import type { QueueError } from '../../errors/queue-error';
import { localQueues } from './local';

describe('local queue close', () => {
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
			/closed/,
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

	test('idle answers at once on a closed worker, with work still waiting', async () => {
		const t = stepped(queues.plain);
		await t.queue.pause();
		await t.queue.add({ n: 1 });
		const worker = t.queue.work(() => ({ double: 0 }));
		await worker.close();
		await worker.idle();
		t.close();
	});

	test('closing the queues settles an idle that was pending', async () => {
		const t = stepped(queues.plain);
		await t.queue.pause();
		await t.queue.add({ n: 1 });
		const worker = t.queue.work(() => ({ double: 0 }));
		const idle = worker.idle();
		t.close();
		await idle;
		await worker.idle();
	});

	test('a grace that is not a duration is a rejection naming the queue', async () => {
		const t = stepped(queues.plain);
		const worker = t.queue.work(() => ({ double: 0 }));
		const error = await rejection(worker.close({ grace: 'soon' as never }));
		expect(error).toBeInstanceOf(TypeError);
		expect((error as TypeError).message).toContain('"plain"');
		await worker.close();
		t.close();
	});

	test('a job still running after the grace goes back to waiting', async () => {
		const t = stepped(queues.plain);
		const started = gate();
		const worker = t.queue.work(() => {
			started.open();
			return new Promise<never>(() => {});
		});
		const handle = await t.queue.add({ n: 1 });
		await started.opened;
		await worker.close({ grace: 0 });
		expect(await t.queue.get(handle.id)).toMatchObject({
			state: 'waiting',
			attempt: 1,
		});
		t.close();
	});

	test('on its last attempt it fails as a lapsed lease does', async () => {
		const t = stepped(queues.once);
		const started = gate();
		const worker = t.queue.work(() => {
			started.open();
			return new Promise<never>(() => {});
		});
		const handle = await t.queue.add({ n: 1 });
		const finished = rejection(handle.finished());
		await started.opened;
		await worker.close({ grace: 0 });
		const error = (await finished) as QueueError;
		expect(error.code).toBe('FAILED');
		expect(error.lastError).toEqual({
			name: 'LeaseLapsed',
			message: 'lease lapsed',
		});
		expect((await t.queue.get(handle.id))?.state).toBe('failed');
		t.close();
	});

	test('a job whose data no longer decodes is active, then failed', async () => {
		const t = stepped(queues.plain);
		await t.queue.pause();
		const handle = await t.queue.add({ n: 1 });
		const stored = t.state.jobs.get(handle.id);
		if (stored) stored.data = '{"n":"bad"}';
		const worker = t.queue.work(() => ({ double: 0 }));
		const events: string[] = [];
		worker.on('active', () => events.push('active'));
		worker.on('failed', () => events.push('failed'));
		await t.queue.resume();
		await worker.idle();
		expect(events).toEqual(['active', 'failed']);
		t.close();
	});

	test('a job put back after the grace queues behind the ones waiting', async () => {
		const t = stepped(queues.plain);
		const started = gate();
		const worker = t.queue.work(() => {
			started.open();
			return new Promise<never>(() => {});
		});
		await t.queue.add({ n: 1 }, { id: 'a' });
		await started.opened;
		await t.queue.add({ n: 2 }, { id: 'b' });
		await worker.close({ grace: 0 });
		const ids = (await t.queue.list('waiting')).map((job) => job.id);
		expect(ids).toEqual(['b', 'a']);
		t.close();
	});
});
