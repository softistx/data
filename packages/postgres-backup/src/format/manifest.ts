import { PostgresBackupError } from '../errors';
import type {
	PostgresExtension,
	PostgresInspection,
	PostgresLocale,
} from '../inspect/types';

/** The entries of a backup, in the order they are written and restored. */
export const ENTRIES = ['database', 'pre-data', 'data', 'post-data'] as const;
export type EntryName = (typeof ENTRIES)[number];

export const FORMAT = 1;

/** What the `database` entry says of the database that was backed up. */
export interface PostgresBackupManifest {
	format: number;
	major: number;
	version: string;
	locale: PostgresLocale;
	extensions: PostgresExtension[];
	schemas: string[];
	tables: { schema: string; name: string; rows: number }[];
	largeObjects: number;
	policyRoles: string[];
	eventTriggers: number;
	/** What the backup does not hold. */
	notKept: string[];
}

const NOT_KEPT = [
	'roles',
	'grants',
	'ownership',
	'database settings',
	'publications',
	'subscriptions',
	'security labels',
	'tablespaces',
];

export function manifestOf(found: PostgresInspection): PostgresBackupManifest {
	return {
		format: FORMAT,
		major: found.major,
		version: found.version,
		locale: found.locale,
		extensions: found.extensions,
		schemas: found.schemas,
		tables: found.tables.map(({ schema, name, rows }) => ({
			schema,
			name,
			rows: rows as number,
		})),
		largeObjects: found.largeObjects,
		policyRoles: found.policyRoles,
		eventTriggers: found.eventTriggers,
		notKept: NOT_KEPT,
	};
}

const strings = (value: unknown): boolean =>
	Array.isArray(value) && value.every((v) => typeof v === 'string');

function isManifest(value: unknown): value is PostgresBackupManifest {
	const m = value as Partial<PostgresBackupManifest> | null;
	return (
		m?.format === FORMAT &&
		Number.isInteger(m.major) &&
		typeof m.locale?.encoding === 'string' &&
		Array.isArray(m.extensions) &&
		m.extensions.every((e) => typeof e?.name === 'string') &&
		Array.isArray(m.tables) &&
		m.tables.every(
			(t) => typeof t?.name === 'string' && Number.isInteger(t.rows),
		) &&
		Number.isInteger(m.largeObjects) &&
		Number.isInteger(m.eventTriggers) &&
		strings(m.schemas) &&
		strings(m.policyRoles)
	);
}

export function parseManifest(text: string): PostgresBackupManifest {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		value = undefined;
	}
	if (!isManifest(value)) {
		throw new PostgresBackupError(
			'postgresTarget: the database entry is not one this version wrote',
			'MALFORMED',
		);
	}
	return value;
}
