/** What the target database already holds, so its entries are not restored again. */
export interface Present {
	extensions: readonly string[];
	/** The backup's schemas that are already there. */
	schemas: readonly string[];
	/** Every schema of the backup: a name may hold spaces. */
	allSchemas: readonly string[];
}

const ENTRY = /^\d+; \d+ \d+ (.*)$/;

/** The longest of the backup's schema names that `rest` starts with. */
function schemaIn(rest: string, all: readonly string[]): string | undefined {
	return all
		.filter((name) => rest === name || rest.startsWith(`${name} `))
		.sort((a, b) => b.length - a.length)[0];
}

function skipped(entry: string, present: Present): boolean {
	if (entry.startsWith('COMMENT - EXTENSION ')) return true;
	if (entry.startsWith('EXTENSION - ')) {
		const name = entry.slice('EXTENSION - '.length).trimEnd();
		return present.extensions.includes(name);
	}
	if (!entry.startsWith('SCHEMA - ')) return false;
	const name = schemaIn(entry.slice('SCHEMA - '.length), present.allSchemas);
	return name !== undefined && present.schemas.includes(name);
}

/**
 * A `pg_restore -l` list without the entries the target already has, and
 * without comments on extensions, which only their owner may write.
 */
export function filterList(list: string, present: Present): string {
	return list
		.split('\n')
		.filter((line) => {
			const entry = ENTRY.exec(line)?.[1];
			return entry === undefined || !skipped(entry, present);
		})
		.join('\n');
}
