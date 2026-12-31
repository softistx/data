export interface PostgresExtension {
	name: string;
	version: string;
	schema: string;
}

export interface PostgresTable {
	schema: string;
	name: string;
	/** Counted exactly. Absent when rows were not asked for, or cannot be read. */
	rows?: number | undefined;
}

export interface PostgresRelation {
	schema: string;
	name: string;
}

export interface PostgresLocale {
	encoding: string;
	collate: string;
	ctype: string;
	/** `libc`, `icu` or `builtin`. */
	provider: 'libc' | 'icu' | 'builtin';
	/** The ICU or built-in locale, when the provider has one. */
	locale?: string | undefined;
	icuRules?: string | undefined;
}

export interface PostgresAccount {
	name: string;
	superuser: boolean;
	canCreateDatabases: boolean;
}

export interface PostgresServer {
	major: number;
	/** `server_version`, as the server says it. */
	version: string;
	account: PostgresAccount;
}

export interface PostgresDatabaseAccount extends PostgresAccount {
	/** A member of the role that owns the database. */
	ownerMember: boolean;
	/** Nothing is out of its reach: no `unreadable`, no `rowSecurity`, every large object. */
	canReadEverything: boolean;
	/** Tables, sequences and schemas it may not read. */
	unreadable: PostgresRelation[];
	/** Tables whose row-level security would filter what it reads. */
	rowSecurity: PostgresRelation[];
	unreadableLargeObjects: number;
}

export interface PostgresInspection extends PostgresServer {
	database: string;
	account: PostgresDatabaseAccount;
	locale: PostgresLocale;
	/** Every installed extension, `plpgsql` included. */
	extensions: PostgresExtension[];
	/** Ordinary tables and partitions, those of an extension left out. */
	tables: PostgresTable[];
	/** Schemas that are not the system's and not an extension's. */
	schemas: string[];
	largeObjects: number;
	/** Roles the row-level security policies name. */
	policyRoles: string[];
	eventTriggers: number;
}
