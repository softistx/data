import type { BackupInfo } from '@softistx/backup';
import { PostgresBackupError } from '../errors';

/**
 * The backup `at` names: an id as it is, a time as the newest backup made
 * at or before it, nothing as the newest of all.
 */
export function chosenBackup(
	backups: readonly BackupInfo[],
	at: string | Date | undefined,
	where: string,
): string {
	if (typeof at === 'string') return at;
	if (at !== undefined && !(at instanceof Date && !Number.isNaN(+at))) {
		throw new TypeError(`${where}: at must be a backup's id or a valid Date`);
	}
	const before = backups
		.filter((b) => at === undefined || b.createdAt.getTime() <= at.getTime())
		.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
		.at(-1);
	if (!before) {
		throw new PostgresBackupError(
			at === undefined
				? `${where}: the repository holds no backup yet`
				: `${where}: no backup was made at or before that time`,
			'NOT_FOUND',
		);
	}
	return before.id;
}

/** A name no database has yet: 43 bytes, under PostgreSQL's 63. */
export const drillName = (): string =>
	`nxgt_drill_${crypto.randomUUID().replaceAll('-', '')}`;
