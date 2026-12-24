import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { useRedis } from '../../../test/fixtures';
import { bindQueue } from '../binding/bind-queue';
import { defineQueue } from '../definition/define-queue';
import { queueKeys } from '../keys';
import { claim } from './claim/claim';
import { complete, fail } from './settle';

const servers = useRedis();
const client = () => servers.redis.client;
const send = (...args: string[]) => client().send(args[0] ?? '', args.slice(1));
const schema = z.object({ ok: z.boolean() });
const AGE = 200;

const options = {
	schema,
	attempts: 1,
	keepFailed: AGE,
	keepCompleted: { age: AGE },
};
const plain = defineQueue({ name: 'quiet', ...options });
const grouped = defineQueue({
	name: 'quiet-grouped',
	...options,
	groups: { concurrency: 1 },
});

function handler(job: { data: { ok: boolean } }) {
	if (!job.data.ok) throw new Error('boom');
}

/** One completed and one failed job, then no worker. */
async function finishTwo(definition: typeof plain) {
	const queue = bindQueue(client(), definition);
	const group = definition.groups ? { group: 'g' } : {};
	await queue.add({ ok: true }, { id: 'done', ...group });
	await queue.add({ ok: false }, { id: 'lost', ...group });
	const worker = queue.work(handler);
	await worker.idle();
	await worker.close();
	return queue;
}

async function expectGone(definition: typeof plain) {
	const keys = queueKeys(definition.name);
	expect(await send('EXISTS', keys.job('done'), keys.job('lost'))).toBe(0);
	expect(await send('ZCARD', keys.completed)).toBe(0);
	expect(await send('ZCARD', keys.failed)).toBe(0);
}

describe('a finished job past its age, with no other job settling', () => {
	for (const definition of [plain, grouped as typeof plain]) {
		test(`goes on a worker's first claim (${definition.name})`, async () => {
			const queue = await finishTwo(definition);
			const counts = await queue.counts();
			expect(counts).toMatchObject({ completed: 1, failed: 1 });
			await Bun.sleep(AGE + 50);
			const worker = queue.work(handler);
			await worker.idle();
			// The claim is the first thing a worker does; `idle` may answer before it.
			await Bun.sleep(100);
			await worker.close();
			await expectGone(definition);
		});
	}

	test('goes while an idle worker waits', async () => {
		const queue = bindQueue(client(), plain);
		await queue.add({ ok: true }, { id: 'done' });
		await queue.add({ ok: false }, { id: 'lost' });
		const worker = queue.work(handler);
		const keys = queueKeys(plain.name);
		// The idle wait is at most 5 s.
		const deadline = Date.now() + 9_000;
		await worker.idle();
		while (
			Date.now() < deadline &&
			(await send('EXISTS', keys.job('done'), keys.job('lost'))) !== 0
		) {
			await Bun.sleep(100);
		}
		await worker.close();
		await expectGone(plain);
	}, 20_000);

	/** `count` failed jobs finished long ago, and one that finished now. */
	async function seed(set: string, count: number) {
		const keys = queueKeys(plain.name);
		const ids = Array.from({ length: count }, (_, i) => `old-${i}`);
		for (const id of ids) await send('HSET', keys.job(id), 'data', '{}');
		await send('ZADD', set, ...ids.flatMap((id) => ['1', id]));
		await send('HSET', keys.job('new'), 'data', '{}');
		await send('ZADD', set, String(Date.now() + 60_000), 'new');
	}

	const pass = (definition: typeof plain) =>
		claim(
			client(),
			queueKeys(definition.name),
			1,
			definition.lease,
			undefined,
			undefined,
			definition.name,
			definition,
		);

	test('one claim drops at most 100 of each set, and keeps what is young', async () => {
		const keys = queueKeys(plain.name);
		await seed(keys.completed, 120);
		await seed(keys.failed, 120);
		await pass(plain);
		expect(await send('ZCARD', keys.completed)).toBe(21);
		expect(await send('ZCARD', keys.failed)).toBe(21);
		await pass(plain);
		expect(await send('ZRANGE', keys.completed, '0', '-1')).toEqual(['new']);
		expect(await send('ZRANGE', keys.failed, '0', '-1')).toEqual(['new']);
		expect(await send('EXISTS', keys.job('old-0'), keys.job('old-119'))).toBe(
			0,
		);
		expect(await send('EXISTS', keys.job('new'))).toBe(1);
	});

	test('a paused queue still trims', async () => {
		const keys = queueKeys(plain.name);
		await seed(keys.failed, 1);
		await bindQueue(client(), plain).pause();
		await pass(plain);
		expect(await send('ZRANGE', keys.failed, '0', '-1')).toEqual(['new']);
	});

	test('keepCompleted false drops what an older definition kept', async () => {
		const keys = queueKeys(plain.name);
		await seed(keys.completed, 1);
		await pass(defineQueue({ name: 'quiet', schema, keepCompleted: false }));
		expect(await send('EXISTS', keys.job('old-0'))).toBe(0);
		expect(await send('ZRANGE', keys.completed, '0', '-1')).toEqual(['new']);
	});

	for (const settle of ['complete', 'fail'] as const) {
		test(`${settle}, claiming the next job, trims the other set too`, async () => {
			const keys = queueKeys(plain.name);
			await bindQueue(client(), plain).add({ ok: true }, { id: 'first' });
			const [job] = (await pass(plain)).jobs;
			const other = settle === 'complete' ? keys.failed : keys.completed;
			await seed(other, 1);
			const token = job?.token ?? '';
			if (settle === 'complete') {
				await complete(client(), keys, plain, 'first', token, undefined, true);
			} else {
				const error = { name: 'Error', message: 'boom' };
				await fail(client(), keys, plain, 'first', token, error, null, true);
			}
			expect(await send('ZRANGE', other, '0', '-1')).toEqual(['new']);
		});
	}
});
