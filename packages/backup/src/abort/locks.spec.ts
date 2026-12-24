import { expect, test } from 'bun:test';
import { join } from 'node:path';
import {
	aborting,
	expectAborted,
	isLock,
	isManifest,
	keysOf,
	never,
	overriding,
	setup,
} from '../../test/aborting';
import { rejection } from '../../test/rejection';
import { bindBackup } from '../backups/bind-backup';
import { defineBackup } from '../definition/define-backup';
import type { BackupError } from '../errors/backup-error';
import { localRepository } from '../repository/local';

const run = setup();

/**
 * A `create` aborted once its manifest landed, unanswered, and whose first
 * removal of it is refused: `answer` then lets the put resolve.
 */
async function unanswered() {
	const { signal, reason, hang } = aborting();
	const answer = Promise.withResolvers<void>();
	let removals = 0;
	const flaky = run.over({
		put: async (k, file) => {
			await run.store.put(k, file);
			if (!isManifest(k)) return;
			void hang().catch(() => undefined);
			await answer.promise;
		},
		delete: async (k) => {
			if (isManifest(k) && ++removals === 1) throw new Error('503');
			await run.store.delete(k);
		},
	});
	await expectAborted(
		run.bound(flaky).create(run.source(), { signal }),
		reason,
	);
	return { answer: () => answer.resolve() };
}

async function refusedAsLocked(call: Promise<unknown>) {
	const error = (await rejection(call)) as BackupError;
	expect(error.code).toBe('NOT_STORED');
	expect(error.outcomes[0]).toMatchObject({ error: { code: 'LOCKED' } });
}

test('create keeps its lock while the manifest put is unanswered', async () => {
	const { answer } = await unanswered();
	expect(await run.locks()).toHaveLength(1);
	await refusedAsLocked(run.bound().create(run.source()));
	answer();
	await Bun.sleep(100);
	expect(await run.listed()).toEqual([]);
	expect(await run.locks()).toEqual([]);
});

test('once its lease is lost, a manifest is not removed', async () => {
	const { answer } = await unanswered();
	// Past `expiresAt` and the lease of margin another writer gives it.
	await Bun.sleep(2200);
	const [first] = await run.listed();
	const built = await run.bound().create(run.source(), {
		kind: 'incremental',
		identities: [run.key.identity],
	});
	expect(built.parent).toBe(first as string);
	answer();
	await Bun.sleep(100);
	expect(await run.listed()).toContain(first as string);
	await run.bound().verify(built.id, { identities: [run.key.identity] });
});

test('create keeps its lock while a removal is unanswered', async () => {
	const { signal, reason, abort } = aborting();
	const removal = Promise.withResolvers<void>();
	const stuck = run.over({
		put: async (k, file) => {
			await run.store.put(k, file);
			if (!isManifest(k)) return;
			abort();
			await never();
		},
		delete: async (k) => {
			if (isManifest(k)) await removal.promise;
			await run.store.delete(k);
		},
	});
	await expectAborted(
		run.bound(stuck).create(run.source(), { signal }),
		reason,
	);
	expect(await run.locks()).toHaveLength(1);
	removal.resolve();
	await Bun.sleep(100);
	// The put never answers: the lock is left to run out.
	expect(await run.locks()).toHaveLength(1);
});

test('prune keeps its lock while a delete is unanswered', async () => {
	await run.bound().create(run.source());
	const kept = await run.bound().create(run.source());
	const { signal, reason, hang } = aborting();
	const removal = Promise.withResolvers<void>();
	const stuck = run.over({
		delete: async (k) => {
			if (!isLock(k)) {
				void hang().catch(() => undefined);
				await removal.promise;
			}
			await run.store.delete(k);
		},
	});
	await expectAborted(
		run.bound(stuck).prune({ keep: { last: 1 }, signal }),
		reason,
	);
	expect(await run.locks()).toHaveLength(1);
	await refusedAsLocked(run.bound().create(run.source()));
	removal.resolve();
	await Bun.sleep(100);
	expect(await run.locks()).toEqual([]);
	expect(await run.listed()).toEqual([kept.id]);
});

test('the lock is kept while the first removal hangs, the second refused', async () => {
	const { signal, reason, hang } = aborting();
	const answer = Promise.withResolvers<void>();
	const first = Promise.withResolvers<void>();
	let removals = 0;
	const flaky = run.over({
		put: async (k, file) => {
			await run.store.put(k, file);
			if (!isManifest(k)) return;
			void hang().catch(() => undefined);
			await answer.promise;
		},
		delete: async (k) => {
			if (isManifest(k)) {
				if (++removals === 1) await first.promise;
				else throw new Error('503');
			}
			await run.store.delete(k);
		},
	});
	await expectAborted(
		run.bound(flaky).create(run.source(), { signal }),
		reason,
	);
	answer.resolve();
	await Bun.sleep(100);
	expect(removals).toBe(2);
	expect(await run.locks()).toHaveLength(1);
	first.resolve();
	await Bun.sleep(100);
	expect(await run.locks()).toEqual([]);
});

test('a repository still putting its manifest keeps its lock', async () => {
	const { signal, hang } = aborting();
	const answer = Promise.withResolvers<void>();
	const other = localRepository({ path: join(run.dir.path, 'other') });
	const slow = overriding(
		other,
		{
			put: async (k, file) => {
				await other.put(k, file);
				if (!isManifest(k)) return;
				void hang().catch(() => undefined);
				await answer.promise;
			},
		},
		'other',
	);
	const backups = bindBackup(defineBackup({ name: 'db' }), {
		repositories: [run.store, slow],
		recipients: [run.key.recipient],
		tmpDir: run.tmpDir,
		lock: { lease: 1000 },
	});
	const error = (await rejection(
		backups.create(run.source(), { signal }),
	)) as BackupError;
	expect(error.code).toBe('PARTIAL');
	expect((await keysOf(other)).filter(isLock)).toHaveLength(1);
	answer.resolve();
	await Bun.sleep(100);
	expect((await keysOf(other)).filter(isLock)).toEqual([]);
});
