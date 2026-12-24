import { expect, spyOn, test } from 'bun:test';
import { getEventListeners } from 'node:events';
import { join } from 'node:path';
import {
	aborting,
	expectAborted,
	isLock,
	isManifest,
	never,
	setup,
} from '../../test/aborting';
import { memorySource, memoryTarget } from '../../test/fixtures';
import { rejection } from '../../test/rejection';
import type { BackupError } from '../errors/backup-error';
import { gateOf } from './gate';

const run = setup();

/** Keeps what a put was given: its staged file is gone once the call ended. */
function held() {
	let land = async () => {};
	const put = (k: string, file: string) => {
		const content = Bun.file(file).text();
		const answer = Promise.withResolvers<void>();
		land = async () => {
			const copy = join(run.dir.path, 'late');
			await Bun.write(copy, await content);
			await run.store.put(k, copy);
			answer.resolve();
			await Bun.sleep(50);
		};
		return answer.promise;
	};
	return { put, land: () => land() };
}

test('a lock put that lands after the call is removed', async () => {
	const { signal, reason, hang } = aborting();
	const late = held();
	const slow = run.over({
		put: (k, file) => {
			void hang().catch(() => undefined);
			return late.put(k, file);
		},
	});
	await expectAborted(run.bound(slow).create(run.source(), { signal }), reason);
	await late.land();
	expect(await run.locks()).toEqual([]);
});

test('append-only: a late lock is overwritten as expired, staging nothing', async () => {
	const { signal, reason, hang } = aborting();
	const late = held();
	let first = true;
	const slow = {
		...run.over({
			put: (k, file) => {
				if (!first) return run.store.put(k, file);
				first = false;
				void hang().catch(() => undefined);
				return late.put(k, file);
			},
			delete: async () => {
				throw new Error('AccessDenied');
			},
		}),
		appendOnly: true,
	};
	await expectAborted(run.bound(slow).create(run.source(), { signal }), reason);
	await late.land();
	const [lock] = await run.locks();
	const record = await new Response(await run.store.get(lock as string)).json();
	expect(record.expiresAt).toBe(new Date(0).toISOString());
	expect(await run.staged()).toEqual([]);
});

test('a lease renewal that lands after the call leaves no lock', async () => {
	const { signal, reason, abort } = aborting();
	const late = held();
	let locks = 0;
	const slow = run.over({
		put: (k, file) => {
			if (!isLock(k) || ++locks !== 2) return run.store.put(k, file);
			setTimeout(abort, 10);
			return late.put(k, file);
		},
	});
	const from = {
		kind: 'memory',
		async *entries() {
			yield { name: 'a', open: () => never<never>() };
		},
	};
	await expectAborted(run.bound(slow).create(from, { signal }), reason);
	await late.land();
	expect(await run.locks()).toEqual([]);
});

test('append-only refusing the removal: the backup stays listed, whole', async () => {
	const { signal, reason, abort } = aborting();
	const refusing = {
		...run.over({
			put: async (k, file) => {
				await run.store.put(k, file);
				if (!isManifest(k)) return;
				abort();
				await never();
			},
			delete: async () => {
				throw new Error('AccessDenied');
			},
		}),
		appendOnly: true,
	};
	const error = (await rejection(
		run.bound(refusing).create(run.source(), { signal }),
	)) as BackupError;
	expect(error.code).toBe('ABORTED');
	expect(error.cause).toBe(reason);
	expect(await run.listed()).toEqual([error.id as string]);
	await run
		.bound()
		.verify(error.id as string, { identities: [run.key.identity] });
});

test('a chained create aborted while it reads what it builds on', async () => {
	const full = await run.bound().create(run.source());
	const { signal, reason, hang } = aborting();
	const slow = run.over({
		get: (k) => (k.endsWith('catalog.age') ? hang() : run.store.get(k)),
	});
	await expectAborted(
		run.bound(slow).create(run.source(), {
			kind: 'incremental',
			identities: [run.key.identity],
			signal,
		}),
		reason,
	);
	expect(await run.listed()).toEqual([full.id]);
	expect(await run.locks()).toEqual([]);
	expect(await run.staged()).toEqual([]);
});

test('an aborted read of an unreadable manifest hides no parent', async () => {
	const { id } = await run.bound().create(run.source());
	const broken = join(run.dir.path, 'broken');
	await Bun.write(broken, 'not a manifest');
	await run.store.put(`db/${id}/manifest.json`, broken);
	const { signal, reason, hang } = aborting();
	let reads = 0;
	const slow = run.over({
		get: async (k) =>
			isManifest(k) && ++reads === 2
				? new ReadableStream<Uint8Array>({ pull: () => hang<void>() })
				: run.store.get(k),
	});
	await expectAborted(
		run.bound(slow).prune({ keep: { last: 1 }, dryRun: true, signal }),
		reason,
	);
	expect(reads).toBe(2);
});

test('a later prune finishes what an aborted one left', async () => {
	await run.bound().create(run.source());
	const kept = await run.bound().create(run.source());
	const { signal, reason, hang } = aborting();
	let deletes = 0;
	const slow = run.over({
		delete: (k) =>
			isLock(k) || ++deletes === 1 ? run.store.delete(k) : hang(),
	});
	await expectAborted(
		run.bound(slow).prune({ keep: { last: 1 }, signal }),
		reason,
	);
	// The delete never answers: the lock runs out, and the rest has aged.
	await Bun.sleep(2200);
	const pruned = await run
		.bound()
		.prune({ keep: { last: 1 }, incompleteAfter: 2000 });
	expect(pruned.incomplete).toHaveLength(1);
	const keys: string[] = [];
	for await (const k of run.store.list('db/')) keys.push(k);
	expect(keys.filter((k) => !k.startsWith(`db/${kept.id}/`))).toEqual([]);
});

test('calls that end leave no listener on the signal', async () => {
	const { signal } = aborting();
	const backups = run.bound();
	const { id } = await backups.create(run.source(), { signal });
	await backups.create(run.source(), {
		kind: 'incremental',
		identities: [run.key.identity],
		signal,
	});
	await backups.verify(id, { identities: [run.key.identity], signal });
	await backups.restore(id, memoryTarget(), {
		identities: [run.key.identity],
		signal,
	});
	await backups.prune({ keep: { last: 1 }, signal });
	expect(getEventListeners(signal, 'abort')).toEqual([]);
});

test('a target that throws without cancelling leaves no listener behind', async () => {
	const { id } = await run.bound().create(run.source());
	const { signal } = aborting();
	const failure = new Error('the target is full');
	const call = run
		.bound()
		.restore(
			id,
			{ write: () => Promise.reject(failure) },
			{ identities: [run.key.identity], signal },
		);
	expect(await rejection(call)).toBe(failure);
	await Bun.sleep(50);
	// The stream it was given listens until it is read to the end or cancelled.
	expect(getEventListeners(signal, 'abort')).toEqual([]);
});

test('a source aborted between two entries is closed', async () => {
	const { signal, abort } = aborting();
	const gate = gateOf(
		{ backup: 'db', lease: 1000 } as Parameters<typeof gateOf>[0],
		'create',
		signal,
	);
	let closed = false;
	async function* entries() {
		try {
			yield 1;
			yield 2;
		} finally {
			closed = true;
		}
	}
	const call = (async () => {
		for await (const _ of gate.iterate(entries())) abort();
	})();
	await rejection(call);
	expect(closed).toBe(true);
});

test('a failure decided before an abort keeps its own code', async () => {
	const { signal, abort } = aborting();
	const failing = run.over({
		put: async (k, file) => {
			if (!isLock(k)) throw new Error('the store is full');
			await run.store.put(k, file);
		},
		delete: async (k) => {
			abort();
			await run.store.delete(k);
		},
	});
	const error = (await rejection(
		run.bound(failing).create(run.source(), { signal }),
	)) as BackupError;
	expect(error.code).toBe('NOT_STORED');
	expect(error.outcomes).toHaveLength(1);
});

test('a prune failure decided before an abort keeps its own error', async () => {
	await run.bound().create(run.source());
	await run.bound().create(run.source());
	const { signal, abort } = aborting();
	const failure = new Error('AccessDenied');
	const failing = run.over({
		delete: async (k) => {
			if (!isLock(k)) throw failure;
			abort();
			await run.store.delete(k);
		},
	});
	const call = run.bound(failing).prune({ keep: { last: 1 }, signal });
	expect(await rejection(call)).toBe(failure);
});

test('an aborted signal starts nothing, not even a lock', async () => {
	const { signal, reason, abort } = aborting();
	abort();
	const calls: string[] = [];
	const counted = run.over({
		put: async (k, file) => {
			calls.push(`put ${k}`);
			await run.store.put(k, file);
		},
		get: (k) => {
			calls.push(`get ${k}`);
			return run.store.get(k);
		},
		list: (prefix) => {
			calls.push(`list ${prefix}`);
			return run.store.list(prefix);
		},
		delete: async (k) => {
			calls.push(`delete ${k}`);
			await run.store.delete(k);
		},
	});
	await expectAborted(
		run.bound(counted).create(run.source(), { signal }),
		reason,
	);
	expect(calls).toEqual([]);
});

/** A stream that records being cancelled. */
function watched() {
	const seen = { cancelled: false };
	const stream = new ReadableStream<Uint8Array>({
		cancel: () => {
			seen.cancelled = true;
		},
	});
	return { seen, stream };
}

test('a stream the repository gives after the abort is cancelled', async () => {
	const { id } = await run.bound().create(run.source());
	const { signal, reason, hang } = aborting();
	const answer = Promise.withResolvers<void>();
	const { seen, stream } = watched();
	const late = run.over({
		get: async () => {
			void hang().catch(() => undefined);
			await answer.promise;
			return stream;
		},
	});
	await expectAborted(
		run.bound(late).verify(id, { identities: [run.key.identity], signal }),
		reason,
	);
	answer.resolve();
	await Bun.sleep(20);
	expect(seen.cancelled).toBe(true);
});

test('an entry a source opens after the abort is cancelled', async () => {
	const { signal, reason, hang } = aborting();
	const answer = Promise.withResolvers<void>();
	const { seen, stream } = watched();
	const source = {
		kind: 'memory',
		async *entries() {
			yield {
				name: 'late',
				open: async () => {
					void hang().catch(() => undefined);
					await answer.promise;
					return stream;
				},
			};
		},
	};
	await expectAborted(run.bound().create(source, { signal }), reason);
	answer.resolve();
	await Bun.sleep(20);
	expect(seen.cancelled).toBe(true);
});

test('an abort while verify reads the last entry is not missed', async () => {
	const { id } = await run.bound().create(memorySource({ last: 'the end' }));
	const { signal, reason, abort } = aborting();
	const real = Bun.file.bind(Bun);
	let staged = 0;
	// The staged file is read twice: the catalog, then the entry. The abort
	// falls as the second read starts, past every call on the repository.
	const spy = spyOn(Bun, 'file').mockImplementation(((path: string) => {
		const file = real(path);
		if (!path.endsWith('object.age') || ++staged !== 2) return file;
		return {
			stream: () =>
				file.stream().pipeThrough(
					new TransformStream<Uint8Array, Uint8Array>({
						transform: (chunk, controller) => {
							abort();
							controller.enqueue(chunk);
						},
					}),
				),
		};
	}) as typeof Bun.file);
	try {
		await expectAborted(
			run.bound().verify(id, { identities: [run.key.identity], signal }),
			reason,
		);
		expect(signal.aborted).toBe(true);
	} finally {
		spy.mockRestore();
	}
});

test('a prune aborted between two deletes starts no other', async () => {
	const backups = run.bound();
	await backups.create(run.source());
	await backups.create(run.source());
	const { signal, reason, abort } = aborting();
	const removed: string[] = [];
	const counted = run.over({
		delete: async (k) => {
			await run.store.delete(k);
			if (isLock(k)) return;
			removed.push(k);
			abort();
		},
	});
	await expectAborted(
		run.bound(counted).prune({ keep: { last: 1 }, signal }),
		reason,
	);
	await Bun.sleep(50);
	expect(removed).toHaveLength(1);
});

test('a source has finished closing when the aborted create rejects', async () => {
	const { signal, reason, hang } = aborting();
	let closed = false;
	const source = {
		kind: 'memory',
		async *entries() {
			try {
				yield { name: 'stuck', open: () => hang<ReadableStream<Uint8Array>>() };
			} finally {
				await Bun.sleep(30);
				closed = true;
			}
		},
	};
	await expectAborted(run.bound().create(source, { signal }), reason);
	expect(closed).toBe(true);
});
