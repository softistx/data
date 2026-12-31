import type { Session } from '../connection/client';
import { quoteLiteral, quoteName } from '../connection/quote';
import { PostgresBackupError } from '../errors';
import type { PostgresLocale } from '../inspect/types';

/** `CREATE DATABASE` from `template0` with the backed-up encoding and locale. */
export function createStatement(
	database: string,
	locale: PostgresLocale,
): string {
	const options = [
		`TEMPLATE template0`,
		`ENCODING ${quoteLiteral(locale.encoding)}`,
		`LC_COLLATE ${quoteLiteral(locale.collate)}`,
		`LC_CTYPE ${quoteLiteral(locale.ctype)}`,
		`LOCALE_PROVIDER ${locale.provider}`,
	];
	if (locale.locale !== undefined) {
		const key = locale.provider === 'icu' ? 'ICU_LOCALE' : 'BUILTIN_LOCALE';
		options.push(`${key} ${quoteLiteral(locale.locale)}`);
	}
	if (locale.icuRules !== undefined) {
		options.push(`ICU_RULES ${quoteLiteral(locale.icuRules)}`);
	}
	return `CREATE DATABASE ${quoteName(database)} ${options.join(' ')}`;
}

const BUSY = '55006';

/** Runs a `CREATE DATABASE`, waiting a moment for a template still being left. */
export async function createDatabase(
	session: Session,
	statement: string,
): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			await session.query(statement);
			return;
		} catch (error) {
			if (!(error instanceof PostgresBackupError)) throw error;
			const { sqlState } = error;
			if (sqlState === BUSY && attempt < 10) {
				await Bun.sleep(300);
				continue;
			}
			// An encoding or a locale the target's system does not have.
			if (
				sqlState === '22023' ||
				sqlState === '42809' ||
				sqlState === 'XX000'
			) {
				throw new PostgresBackupError(
					'postgresTarget: the server cannot create a database with the ' +
						`backed-up encoding and locale (SQLSTATE ${sqlState})`,
					'ENCODING',
					{ sqlState },
				);
			}
			throw error;
		}
	}
}
