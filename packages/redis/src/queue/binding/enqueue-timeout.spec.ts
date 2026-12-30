import { afterEach, describe, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import { mailQueue, useRedis } from '../../../test/fixtures';
import { proxy } from '../../../test/proxy';
import { rejection } from '../../../test/rejection';
import { QueueError } from '../../errors/queue-error';
import { defineRedis } from '../../wiring/config/define-redis';
import { openRedis } from '../../wiring/open-redis';
import { queueKeys } from '../keys';
import { bindQueue } from './bind-queue';

const servers = useRedis();
const keys = queueKeys('mails');
const open: { close(): unknown }[] = [];

afterEach(() => {
	for (const one of open.splice(0)) one.close();
});

/** A client behind a proxy that goes silent on demand, connected already. */
async function silenceable() {
	let answering = true;
	const server = proxy(new URL(servers.redis.uri), 0, () => answering);
	const client = new RedisClient(`redis://127.0.0.1:${server.port}`);
	open.push(client, { close: () => server.stop(true) });
	await client.connect();
	await client.send('PING', []);
	return {
		client,
		silence: () => {
			answering = false;
		},
	};
}

describe('a Redis that connected, then stopped replying', () => {
	test('add rejects with ENQUEUE_TIMEOUT within the call bound', async () => {
		const { client, silence } = await silenceable();
		const mails = bindQueue(client, mailQueue);
		// The server holds the script from now on: a first call would only
		// hear `NOSCRIPT` back, and a silent server is never heard.
		await mails.add({ to: 'a@b.c' });
		silence();
		const error = await rejection(
			mails.add({ to: 'a@b.c' }, { id: 'one', enqueueTimeoutMs: 200 }),
		);
		expect(error).toBeInstanceOf(QueueError);
		expect((error as QueueError).code).toBe('ENQUEUE_TIMEOUT');
		expect((error as QueueError).message).toBe(
			'add on "mails": Redis did not answer within 200ms; the script was sent and may still run, so the job may have been added',
		);
		// The command was sent: the server ran it though the answer never came.
		expect(await servers.redis.client.exists(keys.job('one'))).toBe(true);
	});

	test('add and addMany take the bound of the binding', async () => {
		const { client, silence } = await silenceable();
		const mails = bindQueue(client, mailQueue, { enqueueTimeoutMs: 200 });
		silence();
		for (const pending of [
			mails.add({ to: 'a@b.c' }),
			mails.addMany([{ data: { to: 'b@b.c' } }]),
		]) {
			const error = await rejection(pending);
			expect((error as QueueError).code).toBe('ENQUEUE_TIMEOUT');
		}
	});

	test('addMany takes a bound of its own', async () => {
		const { client, silence } = await silenceable();
		const mails = bindQueue(client, mailQueue);
		silence();
		const error = await rejection(
			mails.addMany([{ data: { to: 'b@b.c' } }], { enqueueTimeoutMs: 200 }),
		);
		expect((error as QueueError).code).toBe('ENQUEUE_TIMEOUT');
	});

	test('a wired queue takes the bound of its instance', async () => {
		const { client, silence } = await silenceable();
		const redis = servers.track(
			await openRedis(
				defineRedis({
					client,
					queues: { mail: mailQueue },
					enqueueTimeoutMs: 200,
				}),
			),
		);
		silence();
		const error = await rejection(redis.queues.mail.add({ to: 'a@b.c' }));
		expect((error as QueueError).code).toBe('ENQUEUE_TIMEOUT');
	});

	test('a malformed bound is a TypeError before anything is sent', async () => {
		const client = servers.redis.client;
		expect(() => bindQueue(client, mailQueue, { enqueueTimeoutMs: 0 })).toThrow(
			'bindQueue on "mails": enqueueTimeoutMs is a whole number of milliseconds, 1 or more',
		);
		const mails = bindQueue(client, mailQueue);
		const error = await rejection(
			mails.add({ to: 'a@b.c' }, { enqueueTimeoutMs: 1.5 }),
		);
		expect(error).toBeInstanceOf(TypeError);
		expect(await client.exists(keys.ready)).toBe(false);
	});
});
