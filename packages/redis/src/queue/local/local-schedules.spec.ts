import { describe, expect, test } from 'bun:test';
import { queues, START, stepped } from '../../../test/local-queue';
import { rejection } from '../../../test/rejection';
import type { QueueError } from '../../errors/queue-error';

describe('local queue schedules', () => {
	test('an every schedule adds an occurrence at each tick while a worker is open', async () => {
		const t = stepped(queues.ticks);
		const seen: { id: string; n: number }[] = [];
		const listed = await t.queue.schedules.list();
		expect(listed.map((s) => [s.id, s.every, s.origin])).toEqual([
			['every', 1000, 'definition'],
		]);
		const worker = t.queue.work(({ id, data }) => {
			seen.push({ id, n: data.n });
		});
		t.advance(1000);
		await worker.idle();
		expect(seen).toEqual([{ id: `schedule:every:${START + 1000}`, n: 7 }]);
		t.advance(1000);
		await worker.idle();
		expect(seen.map((s) => s.id)).toEqual([
			`schedule:every:${START + 1000}`,
			`schedule:every:${START + 2000}`,
		]);
		t.close();
	});

	test('nothing is added with no worker, and a worker opened late runs one occurrence on the same grid', async () => {
		const t = stepped(queues.ticks);
		t.advance(5500);
		expect((await t.queue.counts()).waiting).toBe(0);
		const seen: string[] = [];
		const worker = t.queue.work(({ id }) => {
			seen.push(id);
		});
		await worker.idle();
		expect(seen).toEqual([`schedule:every:${START + 1000}`]);
		const [view] = await t.queue.schedules.list();
		expect(view?.next.getTime()).toBe(START + 6000);
		t.close();
	});

	test('a cron schedule fires at its occurrence and moves to the next', async () => {
		const t = stepped(queues.hourly);
		const seen: string[] = [];
		const worker = t.queue.work(({ id }) => {
			seen.push(id);
		});
		const [before] = await t.queue.schedules.list();
		const due = before?.next.getTime() ?? 0;
		expect(due).toBeGreaterThan(START);
		expect(due % 3_600_000).toBe(0);
		t.advance(due - t.now() - 1);
		await worker.idle();
		expect(seen).toEqual([]);
		t.advance(1);
		await worker.idle();
		expect(seen).toEqual([`schedule:top:${due}`]);
		const [after] = await t.queue.schedules.list();
		expect(after?.next.getTime()).toBe(due + 3_600_000);
		t.close();
	});

	test('runtime schedules: upsert, list, remove; the definition is protected', async () => {
		const t = stepped(queues.plain);
		const { schedules } = t.queue;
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
		expect(view?.next.getTime()).toBeGreaterThan(t.now());
		await schedules.remove('daily');
		expect(await schedules.list()).toEqual([]);
		expect(
			((await rejection(schedules.remove('daily'))) as QueueError).code,
		).toBe('NOT_FOUND');
		const ticks = stepped(queues.ticks);
		expect(
			await rejection(ticks.queue.schedules.remove('every')),
		).toBeInstanceOf(TypeError);
		t.close();
		ticks.close();
	});
});
