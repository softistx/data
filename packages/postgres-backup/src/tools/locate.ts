import { access, constants } from 'node:fs/promises';
import { join } from 'node:path';
import { PostgresBackupError } from '../errors';

/** The majors this version backs up and restores. */
export const SUPPORTED_MAJORS = [15, 16, 17, 18, 19] as const;

/** The folder holding `pg_dump` and `pg_restore` of a server major. */
export type ToolsDirectory = (major: number) => string;

/** Where Debian's and Ubuntu's packages put them. */
export const debianToolsDirectory: ToolsDirectory = (major) =>
	`/usr/lib/postgresql/${major}/bin`;

export function supportedMajor(major: number, where: string): void {
	if (!(SUPPORTED_MAJORS as readonly number[]).includes(major)) {
		throw new PostgresBackupError(
			`${where}: PostgreSQL ${major} is not supported; 15 to 19 are`,
			'UNSUPPORTED_VERSION',
		);
	}
}

/** The path of `tool` for `major`, checked to be there and executable. */
export async function toolPath(
	directory: ToolsDirectory,
	major: number,
	tool: 'pg_dump' | 'pg_restore',
	where: string,
): Promise<string> {
	const path = join(directory(major), tool);
	try {
		await access(path, constants.X_OK);
	} catch (cause) {
		throw new PostgresBackupError(
			`${where}: ${tool} of PostgreSQL ${major} is not at ${path}`,
			'TOOL_MISSING',
			{ cause },
		);
	}
	return path;
}
