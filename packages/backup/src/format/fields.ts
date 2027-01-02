/** Checks both manifest and catalog readers make on untrusted JSON. */

export const SHA256 = /^[0-9a-f]{64}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A whole number, 0 or more, that a `number` holds exactly. */
export function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Whether every key of `value` is one of `known`. */
export function onlyKeys(
	value: Record<string, unknown>,
	known: readonly string[],
): boolean {
	return Object.keys(value).every((key) => known.includes(key));
}

/** The order of two strings by their UTF-8 bytes, which `<` is not. */
export function byBytes(a: string, b: string): number {
	return Buffer.compare(Buffer.from(a), Buffer.from(b));
}
