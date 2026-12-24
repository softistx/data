import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	spyOn,
	test,
} from 'bun:test';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { SourceEntry } from '@softistx/backup';
import type { ClientSession } from 'mongodb';
import { type Harness, harness } from '../test/fixtures';
import { startMongo, type TestServer } from '../test/mongo';
import { rejection } from '../test/rejection';
import { mongoSource } from './source/mongo-source';
import { mongoTarget } from './target/mongo-target';

/** Longer than any test waits: a command the server does not answer. */
const BLOCKED = 6000;

let server: TestServer;
let h: Harness;

beforeAll(async () => {
	server = await startMongo();
}, 120_000);
afterAll(() => server?.stop());
beforeEach(async () => {
	await server.reset();
	await server.client.db('restored').dropDatabase();
	await server.db.collection('a').insertMany([{ n: 1 }, { n: 2 }]);
	h = await harness();
});
afterEach(async () => {
	await server.clearFailures();
	await h.remove();
});

const restored = () => server.client.db('restored');

/** The server takes the command, and answers only `BLOCKED` later. */
const hang = (commands: string[]) =>
	server.failNext(
		commands,
		{ blockConnection: true, blockTimeMS: BLOCKED },
		10,
	);

/** A signal that aborts after `ms`, and the reason it aborts with. */
function abortAfter(ms: number) {
	const controller = new AbortController();
	const reason = new Error('enough');
	setTimeout(() => controller.abort(reason), ms);
	return { signal: controller.signal, reason };
}

/**
 * Every snapshot session the client starts from here on: the backup's own.
 * The driver starts others, implicit, for the commands the server is still
 * blocking; those end when it answers.
 */
function sessions(): ClientSession[] {
	const started: ClientSession[] = [];
	const start = server.client.startSession.bind(server.client);
	const spy = spyOn(server.client, 'startSession').mockImplementation(
		(options) => {
			const session = start(options);
			if (options?.snapshot) started.push(session);
			return session;
		},
	);
	restoreSpy = () => spy.mockRestore();
	return started;
}
let restoreSpy: (() => void) | undefined;
afterEach(() => restoreSpy?.());

/** Waits, a bounded time, until `check` says so. */
async function until(check: () => boolean | Promise<boolean>): Promise<void> {
	for (let i = 0; i < 30; i++) {
		if (await check()) return;
		await Bun.sleep(100);
	}
	throw new Error('it never happened');
}

async function read(entries: AsyncIterable<SourceEntry>): Promise<void> {
	for await (const entry of entries) {
		for await (const _chunk of await entry.open()) {
		}
	}
}

describe('mongoSource with a signal, while the server does not answer', () => {
	for (const command of [
		'listCollections',
		'listIndexes',
		'distinct',
		'find',
	]) {
		test(`a full read ends on ${command}, its sessions ended`, async () => {
			const started = sessions();
			await hang([command]);
			const { signal, reason } = abortAfter(500);
			const source = mongoSource({ db: server.db });
			const at = performance.now();
			const error = await rejection(
				read(source.entries(undefined, { signal })),
			);
			expect(error).toBe(reason);
			expect(performance.now() - at).toBeLessThan(BLOCKED - 1000);
			await until(() => started.every((session) => session.hasEnded));
		});
	}

	for (const command of ['ping', 'aggregate']) {
		test(`an incremental read ends on ${command}`, async () => {
			const source = mongoSource({ db: server.db });
			const full = await h.backups.create(source);
			await server.db.collection('a').insertOne({ n: 3 });
			await hang([command]);
			const { signal } = abortAfter(500);
			const at = performance.now();
			const error = await rejection(
				h.backups.create(source, {
					kind: 'incremental',
					identities: [h.identity],
					signal,
				}),
			);
			expect(error).toMatchObject({ code: 'ABORTED' });
			expect(performance.now() - at).toBeLessThan(BLOCKED - 1000);
			expect((await h.backups.list()).backups.map((b) => b.id)).toEqual([
				full.id,
			]);
		});
	}

	test('a create ends ABORTED, lists nothing and ends the snapshot session', async () => {
		const started = sessions();
		await hang(['find']);
		const { signal, reason } = abortAfter(500);
		const error = await rejection(
			h.backups.create(mongoSource({ db: server.db }), { signal }),
		);
		expect(error).toMatchObject({ code: 'ABORTED', cause: reason });
		expect((await h.backups.list()).backups).toEqual([]);
		expect(started.length).toBeGreaterThan(0);
		await until(() => started.every((session) => session.hasEnded));
	});

	test('an already aborted signal reads nothing', async () => {
		const started = sessions();
		const signal = AbortSignal.abort(new Error('no'));
		const source = mongoSource({ db: server.db });
		expect(await rejection(read(source.entries(undefined, { signal })))).toBe(
			signal.reason,
		);
		expect(started).toEqual([]);
	});
});

describe('mongoTarget with a signal, while the server does not answer', () => {
	const staging = async () =>
		(await restored().listCollections().toArray()).filter((c) =>
			c.name.startsWith('nxgt-restore-'),
		);

	for (const command of ['create', 'insert', 'createIndexes']) {
		test(`a restore ends on ${command} and leaves no staging collection`, async () => {
			await server.db.collection('a').createIndex({ n: 1 });
			const created = await h.backups.create(mongoSource({ db: server.db }));
			await server.failNext(
				[command],
				{ blockConnection: true, blockTimeMS: 2000 },
				1,
			);
			const { signal } = abortAfter(500);
			const at = performance.now();
			const error = await rejection(
				h.backups.restore(created.id, mongoTarget({ db: restored() }), {
					identities: [h.identity],
					signal,
				}),
			);
			expect(error).toMatchObject({ code: 'ABORTED' });
			expect(performance.now() - at).toBeLessThan(1500);
			// The command lands after the call ended: what it made goes too.
			await Bun.sleep(2500);
			expect(await staging()).toEqual([]);
			expect(await restored().listCollections().toArray()).toEqual([]);
		});
	}

	test('a changes entry that cannot be applied leaves no staged file', async () => {
		const source = mongoSource({ db: server.db });
		await h.backups.create(source);
		await server.db.collection('a').insertOne({ n: 3 });
		const next = await h.backups.create(source, {
			kind: 'incremental',
			identities: [h.identity],
		});
		const tmpDir = join(h.path, 'staged');
		await mkdir(tmpDir);
		// The full backup's documents go in by `insert`; the change by `update`.
		await hang(['update']);
		const { signal } = abortAfter(1000);
		const at = performance.now();
		const error = await rejection(
			h.backups.restore(next.id, mongoTarget({ db: restored(), tmpDir }), {
				identities: [h.identity],
				signal,
			}),
		);
		expect(error).toMatchObject({ code: 'ABORTED' });
		expect(performance.now() - at).toBeLessThan(BLOCKED - 1000);
		await until(async () => (await readdir(tmpDir)).length === 0);
	});
});
