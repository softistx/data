/** `name` as a quoted SQL identifier: any UTF-8 but NUL is a name. */
export const quoteName = (name: string): string =>
	`"${name.replaceAll('"', '""')}"`;

/** `value` as a SQL string literal, for the statements that take no parameter. */
export const quoteLiteral = (value: string): string =>
	`E'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`;
