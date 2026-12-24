import { afterEach, beforeEach, expect } from 'bun:test';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { bindBackup } from '../src/backups/bind-backup';
import { defineBackup } from '../src/definition/define-backup';
import { BackupError } from '../src/errors/backup-error';
import { localRepository } from '../src/repository/local';
import type { Repository } from '../src/repository/types';
import { bytes, folder, type KeyPair, keyPair, memorySource } from './fixtures';
import { rejection } from './rejection';

export const never = <T = never>() => new Promise<T>(() => {});

/** `store`, with the calls `over` replaces. */
export const overriding = (
	store: Repository,
	calls: Partial<Repository>,
	name = 'local',
): Repository => ({
	name,
	put: (k, file) => store.put(k, file),
	get: (k) => store.get(k),
	list: (prefix) => store.list(prefix),
	delete: (k) => store.delete(k),
	...calls,
});

export const isLock = (k: string) => k.split('/')[1] === 'locks';

export async function keysOf(store: Repository): Promise<string[]> {
	const found: string[] = [];
	for await (const k of store.list('db/')) found.push(k);
	return found;
}

/** A controller, and a way to abort it once something was reached. */
export function aborting() {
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

export async function expectAborted(call: Promise<unknown>, reason: unknown) {
	const error = (await rejection(call)) as BackupError;
	expect(error).toBeInstanceOf(BackupError);
	expect(error.code).toBe('ABORTED');
	expect(error.cause).toBe(reason);
}

/**
 * A folder per spec, with a local repository, a key and a binding whose
 * lease of a second is also the longest a clean-up waits.
 */
export function setup() {
	const state = {} as {
		dir: Awaited<ReturnType<typeof folder>>;
		tmpDir: string;
		key: KeyPair;
		store: Repository;
	};
	beforeEach(async () => {
		state.dir = await folder();
		state.tmpDir = join(state.dir.path, 'tmp');
		await mkdir(state.tmpDir);
		state.key = await keyPair();
		state.store = localRepository({ path: join(state.dir.path, 'repo') });
	});
	afterEach(() => state.dir.remove());
	const bound = (repository: Repository = state.store) =>
		bindBackup(defineBackup({ name: 'db' }), {
			repositories: [repository],
			recipients: [state.key.recipient],
			tmpDir: state.tmpDir,
			lock: { lease: 1000 },
		});
	return Object.assign(state, {
		bound,
		source: () => memorySource({ a: bytes(2000), b: 'text' }),
		over: (calls: Partial<Repository>) => overriding(state.store, calls),
		listed: async () => (await bound().list()).backups.map((b) => b.id),
		locks: async () => (await keysOf(state.store)).filter(isLock),
		staged: () => readdir(state.tmpDir),
	});
}

export const isManifest = (k: string) => k.endsWith('manifest.json');
