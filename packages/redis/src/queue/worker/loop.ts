import type { z } from 'zod';
import { claim } from '../scripts/claim/claim';
import type { ClaimedJob } from '../scripts/claim/replies';
import type { WorkerContext } from './context';
import { announce, emit } from './events';
import { fireDue, MAX_WAIT, waitMs } from './fire';
import { giveBack } from './give-back';
import { markDrained, settleIdle } from './idle';
import { runSlot } from './job/run-job';
import { syncRetryIn, syncSchedules } from './sync';

/** The wait after a Redis failure, doubling up to the cap, reset by a success. */
const FIRST_RETRY = 1_000;
const MAX_RETRY = 30_000;

/** Sleeps `ms`, or less when the worker closes. */
function sleep(
	context: Pick<WorkerContext, 'stopSleeping'>,
	ms: number,
): Promise<void> {
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			context.stopSleeping.delete(done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		context.stopSleeping.add(done);
	});
}

function start<S extends z.ZodType>(
	context: WorkerContext<S>,
	job: ClaimedJob,
): void {
	const slot: Promise<void> = runSlot(context, job)
		.then(undefined, (error) => emit(context, 'error', error))
		.then(() => {
			context.slots.delete(slot);
			context.slotFreed?.();
			settleIdle(context);
		});
	context.slots.add(slot);
}

async function waitForWork(
	context: WorkerContext,
	wait: number,
): Promise<void> {
	// A duplicate keeps only Bun's own `maxRetries`: once Redis was down past
	// them it stays closed, and the background reconnect re-opens the client
	// alone. A waiter that is not connected is replaced by a fresh one, so the
	// worker waits again once the client is back (nxgt-data#449).
	if (context.waiter !== undefined && !context.waiter.connected) {
		const lost = context.waiter;
		context.waiter = undefined;
		lost.close();
	}
	context.waiter ??= await context.client.duplicate();
	// Closed while the connection was opening: nothing to wait for.
	if (!context.open) return;
	const ms = Math.max(1, Math.min(wait, MAX_WAIT));
	await context.waiter.send('BLPOP', [context.keys.wake, String(ms / 1000)]);
}

/** Claims jobs into free slots, then waits for work, until the worker closes. */
export async function loop<S extends z.ZodType>(
	context: WorkerContext<S>,
): Promise<void> {
	let retry = FIRST_RETRY;
	while (context.open) {
		try {
			const free = context.concurrency - context.slots.size;
			if (free <= 0) {
				await new Promise<void>((resolve) => {
					context.slotFreed = resolve;
				});
				context.slotFreed = undefined;
				continue;
			}
			// Before the first claim; never rejects, so a failed SYNC stalls no job.
			await syncSchedules(context);
			if (!context.open) break;
			const reply = await claim(
				context.client,
				context.keys,
				free,
				context.definition.lease,
				context.definition.rateLimit,
				context.definition.groups,
				context.definition.name,
				context.definition,
			);
			retry = FIRST_RETRY;
			announce(context, reply);
			// A reply after the close starts nothing: its jobs are given back.
			if (context.open) for (const job of reply.jobs) start(context, job);
			else await giveBack(context, reply.jobs);
			// Between the claim and the wait, so a busy worker fires too.
			const round = await fireDue(context, reply.due);
			markDrained(context, reply.jobs.length === 0 && round.added === 0);
			if (context.open && context.slots.size < context.concurrency) {
				await waitForWork(
					context,
					Math.min(waitMs(reply.next, round, Date.now()), syncRetryIn(context)),
				);
			}
		} catch (error) {
			// Closing the connection ends a pending wait: expected then, and only then.
			if (!context.open) break;
			emit(context, 'error', error);
			await sleep(context, retry);
			retry = Math.min(retry * 2, MAX_RETRY);
		}
	}
	await context.waiter?.close();
}
