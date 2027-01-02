import { afterEach, beforeEach } from 'bun:test';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bindBackup } from '../src/backups/bind-backup';
import type { BindBackupOptions } from '../src/backups/context';
import { defineBackup } from '../src/definition/define-backup';
import { localRepository } from '../src/repository/local';
import type { Repository } from '../src/repository/types';
import {
	folder,
	type KeyPair,
	keyPair,
	memorySource,
	memoryTarget,
} from './fixtures';

const app = defineBackup({ name: 'app' });

/** A local repository per spec, and what a format 2 backup needs on it. */
export function format2Repository() {
	let root: Awaited<ReturnType<typeof folder>>;
	let keys: KeyPair;
	beforeEach(async () => {
		root = await folder();
		keys = await keyPair();
	});
	afterEach(() => root.remove());

	const path = (id: string, file = '') =>
		join(root.path, 'local', 'app', id, file);
	const local = () =>
		localRepository({ path: join(root.path, 'local'), name: 'local' });

	function bound(
		options: Partial<BindBackupOptions> = {},
		repository: Repository = local(),
	) {
		return bindBackup(app, {
			repositories: [repository],
			recipients: [keys.recipient],
			tmpDir: root.path,
			format: 2,
			...options,
		});
	}

	/** One incremental backup of `files`, or the first, full one. */
	async function backup(
		files: Record<string, string>,
		options: Partial<BindBackupOptions> = {},
	): Promise<string> {
		const backups = bound(options);
		const first = (await backups.list()).backups.length === 0;
		const created = await backups.create(
			memorySource(files),
			first ? {} : { kind: 'incremental', identities: [keys.identity] },
		);
		return created.id;
	}

	async function restored(
		id: string,
		options: Partial<BindBackupOptions> = {},
	): Promise<Record<string, string>> {
		const target = memoryTarget();
		await bound(options).restore(id, target, { identities: [keys.identity] });
		return Object.fromEntries(
			[...target.written].map(([name, value]) => [
				name,
				new TextDecoder().decode(value),
			]),
		);
	}

	return {
		bound,
		backup,
		restored,
		local,
		path,
		keys: () => keys,
		root: () => root.path,
		/** The ids that have a folder, oldest first. */
		ids: async (): Promise<string[]> =>
			(await readdir(join(root.path, 'local', 'app')))
				.filter((name) => name !== 'locks')
				.sort(),
		manifest: async (id: string) =>
			JSON.parse(await readFile(path(id, 'manifest.json'), 'utf8')),
		/** Writes `change` of the manifest back, as the format writes it. */
		async rewrite(
			id: string,
			change: (manifest: Record<string, unknown>) => unknown,
		): Promise<void> {
			const file = path(id, 'manifest.json');
			const value = JSON.parse(await readFile(file, 'utf8'));
			await writeFile(file, `${JSON.stringify(change(value))}\n`);
		},
		digest: async (file: string): Promise<string> =>
			createHash('sha256')
				.update(await readFile(file))
				.digest('hex'),
	};
}
