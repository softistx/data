import { describe, expect, test } from 'bun:test';
import { folder, keyPair } from '../../test/fixtures';
import { bindBackup } from '../backups/bind-backup';
import { createContext } from '../backups/context';
import { defineBackup } from '../definition/define-backup';
import type { Repository } from '../repository/types';
import { acquireLock } from './lock';
import { LOCK_FORMAT } from './record';

const MANY = 3000;

/** A store in memory holding `MANY` locks long expired, counting requests. */
function piled(options: { refuses?: boolean; delay?: number } = {}) {
	const files = new Map<string, string>();
	for (let i = 0; i < MANY; i++) {
		const id = `20000101T000000000Z-${i.toString(16).padStart(8, '0')}`;
		files.set(
			`app/locks/${id}.json`,
			JSON.stringify({
				format: LOCK_FORMAT,
				id,
				operation: 'create',
				expiresAt: new Date(0).toISOString(),
			}),
		);
	}
	const count = { get: 0, delete: 0, list: 0, atOnce: 0, most: 0 };
	const repository: Repository = {
		name: 'memory',
		appendOnly: true,
		async put(key, file) {
			files.set(key, await Bun.file(file).text());
		},
		async get(key) {
			count.get++;
			count.most = Math.max(count.most, ++count.atOnce);
			await Bun.sleep(options.delay ?? 0);
			count.atOnce--;
			const text = files.get(key);
			return text === undefined
				? undefined
				: (new Response(text).body as ReadableStream<Uint8Array>);
		},
		async *list(prefix) {
			count.list++;
			yield* [...files.keys()].filter((key) => key.startsWith(prefix));
		},
		async delete(key) {
			count.delete++;
			if (options.refuses) throw new Error('Access Denied.');
			files.delete(key);
		},
	};
	return { repository, files, count };
}

async function acquire(repository: Repository, lease = 60_000) {
	const tmp = await folder();
	const definition = defineBackup({ name: 'app' });
	const recipients: [string] = [(await keyPair()).recipient];
	bindBackup(definition, { repositories: [repository], recipients });
	const ctx = createContext(definition, {
		repositories: [repository],
		recipients,
		lock: { lease },
	});
	const held = await acquireLock(ctx, repository, 'create', tmp.path, 'create');
	return {
		lease: held,
		async done() {
			await held.release();
			await tmp.remove();
		},
	};
}

describe(`${MANY} expired locks`, () => {
	test('each is read once, and a refused delete is not repeated', async () => {
		const { repository, count } = piled({ refuses: true });
		const taken = await acquire(repository);
		expect(count).toMatchObject({ get: MANY, delete: 1, list: 1 });
		expect(count.most).toBeGreaterThan(1);
		expect(count.most).toBeLessThanOrEqual(32);
		await taken.done();
	});

	test('are all removed where the credentials may delete', async () => {
		const { repository, files } = piled();
		const taken = await acquire(repository);
		expect(files.size).toBe(1);
		await taken.done();
		expect(files.size).toBe(0);
	});

	test('the lease is renewed while they are read', async () => {
		// About 1.5 s of reading, against a lease of 1 s.
		const { repository } = piled({ refuses: true, delay: 16 });
		const taken = await acquire(repository, 1000);
		expect(taken.lease.held()).toBe(true);
		await taken.done();
	}, 30_000);
});
