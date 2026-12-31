import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { PostgresConnection } from '../connection/options';
import { databaseArgument, restoreEnv } from '../tools/env';
import { restoreFile, restoreStream, tableOfContents } from '../tools/restore';
import { filterList, type Present } from './list';

export interface Restoring {
	pgRestore: string;
	connection: PostgresConnection;
	/** Who `pg_restore` runs as, once connected. */
	role?: string | undefined;
	tmpDir: string;
	signal?: AbortSignal | undefined;
}

const flags = (to: Restoring) => [
	'--exit-on-error',
	'--no-owner',
	'--no-acl',
	'--no-publications',
	'--no-subscriptions',
	'--no-security-labels',
	'--no-tablespaces',
	'--no-password',
	`--dbname=${databaseArgument(to.connection.database)}`,
	// `pg_restore` quotes the name itself.
	...(to.role === undefined ? [] : [`--role=${to.role}`]),
];

const run = (to: Restoring, args: string[]) => ({
	command: [to.pgRestore, ...args],
	env: restoreEnv(to.connection),
	signal: to.signal,
});

/** Row data: piped straight into `pg_restore`, never written to disk. */
export const restoreData = (
	to: Restoring,
	stream: ReadableStream<Uint8Array>,
): Promise<void> => restoreStream(run(to, flags(to)), stream);

/**
 * A schema section: staged in a private folder, removed whatever happens, so
 * that nothing runs before its bytes were checked to the end and its list
 * can be filtered.
 */
export async function restoreSchema(
	to: Restoring,
	stream: ReadableStream<Uint8Array>,
	present: Present,
): Promise<void> {
	const folder = await mkdtemp(join(to.tmpDir, 'nxgt-pg-restore-'));
	try {
		const archive = join(folder, 'section.dump');
		const file = await open(archive, 'wx', 0o600);
		try {
			for await (const chunk of stream) await file.writeFile(chunk);
		} finally {
			await file.close();
		}
		const list = join(folder, 'list');
		const contents = await tableOfContents(run(to, ['--list', archive]));
		await Bun.write(list, filterList(contents, present));
		await restoreFile(run(to, [...flags(to), `--use-list=${list}`, archive]));
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}
