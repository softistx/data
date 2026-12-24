import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
	bytes,
	folder,
	type KeyPair,
	keyPair,
	memorySource,
	memoryTarget,
	streamOf,
} from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import { bindBackup } from '../backups/bind-backup';
import { defineBackup } from '../definition/define-backup';
import { BackupError } from '../errors/backup-error';
import { localRepository } from '../repository/local';
import type { Repository } from '../repository/types';
import type { BackupSource, SourceEntry } from '../source/types';

let dir: Awaited<ReturnType<typeof folder>>;
let tmpDir: string;
let key: KeyPair;
let store: Repository;

beforeEach(async () => {
	dir = await folder();
	tmpDir = join(dir.path, 'tmp');
	await mkdir(tmpDir);
	key = await keyPair();
	store = localRepository({ path: join(dir.path, 'repo') });
});
afterEach(() => dir.remove());

const never = <T = never>() => new Promise<T>(() => {});

/** A binding whose lease of one second is also the longest a clean-up waits. */
const bound = (...repositories: Repository[]) =>
	bindBackup(defineBackup({ name: 'db' }), {
		repositories: (repositories.length ? repositories : [store]) as [
			Repository,
		],
		recipients: [key.recipient],
		tmpDir,
		lock: { lease: 1000 },
	});

/** `store`, with the calls `over` replaces. */
const over = (calls: Partial<Repository>, name = 'local'): Repository => ({
	name,
	put: (k, file) => store.put(k, file),
	get: (k) => store.get(k),
	list: (prefix) => store.list(prefix),
	delete: (k) => store.delete(k),
	...calls,
});

const isLock = (k: string) => k.split('/')[1] === 'locks';

async function keys(): Promise<string[]> {
	const found: string[] = [];
	for await (const k of store.list('db/')) found.push(k);
	return found;
}

/** A controller, and a way to abort it once something was reached. */
function aborting() {
	const controller = new AbortController();
	const reason = new Error('the caller gave up');
	return {
		signal: controller.signal,
		reason,
		abort: () => controller.abort(reason),
		/** Aborts shortly after it is called, and never answers. */
		hang: <T = never>() => {
			setTimeout(() => controller.abort(reason), 20);
			return never<T>();
		},
	};
}

async function expectAborted(call: Promise<unknown>, reason: unknown) {
	const error = (await rejection(call)) as BackupError;
	expect(error).toBeInstanceOf(BackupError);
	expect(error.code).toBe('ABORTED');
	expect(error.cause).toBe(reason);
}

/** Nothing staged, no lock, and no backup listed. */
async function expectNothingLeft() {
	expect(await readdir(tmpDir)).toEqual([]);
	expect((await keys()).filter(isLock)).toEqual([]);
	expect((await bound().list()).backups).toEqual([]);
}

const source = () => memorySource({ a: bytes(2000), b: 'text' });

/** A source of one entry that `open` gives. */
const single = (
	open: SourceEntry['open'],
	extra: Partial<BackupSource> = {},
): BackupSource => ({
	kind: 'memory',
	async *entries() {
		yield { name: 'a', open };
	},
	...extra,
});

test('an already aborted signal reads and writes nothing', async () => {
	const { signal, reason, abort } = aborting();
	abort();
	const from = source();
	await expectAborted(bound().create(from, { signal }), reason);
	expect(from.opened).toEqual([]);
	expect(await keys()).toEqual([]);
	await expectNothingLeft();
});

test('an already aborted signal ends verify, restore and prune', async () => {
	const { id } = await bound().create(source());
	const { signal, reason, abort } = aborting();
	abort();
	const target = memoryTarget();
	await expectAborted(bound().verify(id, { signal }), reason);
	await expectAborted(
		bound().restore(id, target, { identities: [key.identity], signal }),
		reason,
	);
	await expectAborted(bound().prune({ keep: { last: 1 }, signal }), reason);
	expect(target.attempted).toEqual([]);
	expect(await readdir(tmpDir)).toEqual([]);
});

test('a source whose entries never come', async () => {
	const { signal, reason, hang } = aborting();
	const from: BackupSource = {
		kind: 'memory',
		// biome-ignore lint/correctness/useYield: a source that never gets to an entry
		async *entries() {
			await hang();
		},
	};
	await expectAborted(bound().create(from, { signal }), reason);
	await expectNothingLeft();
});

test('a source is given the signal', async () => {
	const { signal } = aborting();
	let given: AbortSignal | undefined;
	await bound().create(
		{
			kind: 'memory',
			// biome-ignore lint/correctness/useYield: an empty source
			async *entries(_since, options) {
				given = options?.signal;
			},
		},
		{ signal },
	);
	expect(given).toBe(signal);
});

test('an entry that never opens', async () => {
	const { signal, reason, hang } = aborting();
	await expectAborted(
		bound().create(
			single(() => hang()),
			{ signal },
		),
		reason,
	);
	await expectNothingLeft();
});

test('an entry whose bytes stop coming is cancelled', async () => {
	const { signal, reason, hang } = aborting();
	let cancelled: unknown;
	const stream = new ReadableStream<Uint8Array>({
		start: (controller) => controller.enqueue(bytes(100_000)),
		pull: () => hang<void>(),
		cancel: (why) => {
			cancelled = why;
		},
	});
	await expectAborted(
		bound().create(
			single(() => stream),
			{ signal },
		),
		reason,
	);
	expect(cancelled).toBe(reason);
	await expectNothingLeft();
});

test('a position that never comes', async () => {
	const { signal, reason, hang } = aborting();
	await expectAborted(
		bound().create(
			single(() => streamOf('x'), { position: () => hang() }),
			{ signal },
		),
		reason,
	);
	await expectNothingLeft();
});

for (const [what, matches] of [
	['an object', (k: string) => k.endsWith('/0.age')],
	['the catalog', (k: string) => k.endsWith('catalog.age')],
	['the lock', isLock],
] as const) {
	test(`a storage that never takes ${what}`, async () => {
		const { signal, reason, hang } = aborting();
		const hanging = over({
			put: (k, file) => (matches(k) ? hang() : store.put(k, file)),
		});
		await expectAborted(bound(hanging).create(source(), { signal }), reason);
		await expectNothingLeft();
	});
}

test('a storage that never lists the locks, and releases ours', async () => {
	const { signal, reason, hang } = aborting();
	const hanging = over({
		list: () => ({
			[Symbol.asyncIterator]: () => ({ next: () => hang() }),
		}),
	});
	await expectAborted(bound(hanging).create(source(), { signal }), reason);
	await expectNothingLeft();
});

test('a release that never answers does not hang the abort', async () => {
	const { signal, reason, hang } = aborting();
	const hanging = over({ delete: () => never() });
	await expectAborted(
		bound(hanging).create(
			single(() => hang()),
			{ signal },
		),
		reason,
	);
	expect(await readdir(tmpDir)).toEqual([]);
});

test('a renewal that never answers does not keep the lock', async () => {
	const controller = new AbortController();
	const reason = new Error('the caller gave up');
	let puts = 0;
	const hanging = over({
		put: (k, file) => {
			if (!isLock(k) || ++puts === 1) return store.put(k, file);
			setTimeout(() => controller.abort(reason), 20);
			return never();
		},
	});
	await expectAborted(
		bound(hanging).create(
			single(() => never()),
			{ signal: controller.signal },
		),
		reason,
	);
	await expectNothingLeft();
});

test('an abort between the last object and the manifest lists nothing', async () => {
	const { signal, reason, abort } = aborting();
	const watched = over({
		put: async (k, file) => {
			await store.put(k, file);
			if (k.endsWith('catalog.age')) abort();
		},
	});
	await expectAborted(bound(watched).create(source(), { signal }), reason);
	await expectNothingLeft();
});

test('an abort just after the manifest landed: the backup is made', async () => {
	const { signal, abort } = aborting();
	const watched = over({
		put: async (k, file) => {
			await store.put(k, file);
			if (k.endsWith('manifest.json')) abort();
		},
	});
	const { id } = await bound(watched).create(source(), { signal });
	expect((await bound().list()).backups.map((b) => b.id)).toEqual([id]);
	expect((await keys()).filter(isLock)).toEqual([]);
});

test('a manifest no storage confirms is aborted and removed, even late', async () => {
	const { signal, reason, hang } = aborting();
	let land = async () => {};
	const hanging = over({
		put: (k, file) => {
			if (!k.endsWith('manifest.json')) return store.put(k, file);
			// Kept aside: the staged file is gone by the time it lands.
			const manifest = Bun.file(file).text();
			const late = Promise.withResolvers<void>();
			land = async () => {
				const copy = join(dir.path, 'late');
				await Bun.write(copy, await manifest);
				await store.put(k, copy);
				late.resolve();
			};
			void hang().catch(() => undefined);
			return late.promise;
		},
	});
	await expectAborted(bound(hanging).create(source(), { signal }), reason);
	await expectNothingLeft();
	await land();
	await Bun.sleep(50);
	expect((await bound().list()).backups).toEqual([]);
});

test('a manifest one storage confirms, one not: PARTIAL', async () => {
	const { signal, hang } = aborting();
	const other = localRepository({
		path: join(dir.path, 'other'),
		name: 'other',
	});
	const hanging = over(
		{
			put: (k, file) =>
				k.endsWith('manifest.json') ? hang() : other.put(k, file),
			get: (k) => other.get(k),
			list: (prefix) => other.list(prefix),
			delete: (k) => other.delete(k),
		},
		'other',
	);
	const error = (await rejection(
		bound(store, hanging).create(source(), { signal }),
	)) as BackupError;
	expect(error.code).toBe('PARTIAL');
	const failed = error.outcomes.find((o) => !o.stored);
	expect(failed).toMatchObject({
		repository: 'other',
		error: { code: 'ABORTED' },
	});
	expect((await bound().list()).backups.map((b) => b.id)).toEqual([
		error.id as string,
	]);
});

test('a storage that never gives a backup back', async () => {
	const { id } = await bound().create(source());
	for (const call of ['verify', 'restore'] as const) {
		for (const matches of ['manifest.json', '/0.age']) {
			const { signal, reason, hang } = aborting();
			const hanging = over({
				get: (k) => (k.endsWith(matches) ? hang() : store.get(k)),
			});
			const backups = bound(hanging);
			await expectAborted(
				call === 'verify'
					? backups.verify(id, { signal })
					: backups.restore(id, memoryTarget(), {
							identities: [key.identity],
							signal,
						}),
				reason,
			);
			expect(await readdir(tmpDir)).toEqual([]);
		}
	}
});

test('a stored stream that stops coming', async () => {
	const { id } = await bound().create(source());
	const { signal, reason, hang } = aborting();
	const hanging = over({
		get: async (k) =>
			k.endsWith('/0.age')
				? new ReadableStream<Uint8Array>({ pull: () => hang<void>() })
				: store.get(k),
	});
	await expectAborted(bound(hanging).verify(id, { signal }), reason);
	expect(await readdir(tmpDir)).toEqual([]);
});

test('a target that never finishes a write', async () => {
	const { id } = await bound().create(source());
	const { signal, reason, hang } = aborting();
	let given: AbortSignal | undefined;
	await expectAborted(
		bound().restore(
			id,
			{
				write: (_name, _stream, options) => {
					given = options?.signal;
					return hang<void>();
				},
			},
			{ identities: [key.identity], signal },
		),
		reason,
	);
	expect(given).toBe(signal);
	expect(await readdir(tmpDir)).toEqual([]);
});

test('a prune whose storage never removes leaves what stays readable', async () => {
	const old = await bound().create(source());
	const kept = await bound().create(source());
	const { signal, reason, hang } = aborting();
	let deletes = 0;
	const hanging = over({
		delete: (k) => {
			if (isLock(k)) return store.delete(k);
			// The manifest goes, then the next delete never answers.
			return ++deletes === 1 ? store.delete(k) : hang();
		},
	});
	await expectAborted(
		bound(hanging).prune({ keep: { last: 1 }, signal }),
		reason,
	);
	expect(deletes).toBe(2);
	expect((await bound().list()).backups.map((b) => b.id)).toEqual([kept.id]);
	expect((await keys()).filter(isLock)).toEqual([]);
	await bound().verify(kept.id, { identities: [key.identity] });
	expect(old.id).not.toBe(kept.id);
});

test('a dry run whose storage never lists', async () => {
	const { signal, reason, hang } = aborting();
	const hanging = over({
		list: () => ({
			[Symbol.asyncIterator]: () => ({ next: () => hang() }),
		}),
	});
	await expectAborted(
		bound(hanging).prune({ keep: { last: 1 }, dryRun: true, signal }),
		reason,
	);
});
