import { type QuotaDefinition, UTC_DAY_MS } from './types';

/** The window's length in milliseconds. */
export function windowMs(definition: { window: 'utc-day' | number }): number {
	return definition.window === 'utc-day' ? UTC_DAY_MS : definition.window;
}

/** The checks `defineQuota` makes, shared with `bindQuota` for a hand-written definition. */
export function checkQuota<P>(
	definition: QuotaDefinition<P>,
	call: string,
): void {
	const { name, cap, window } = definition;
	if (typeof name !== 'string' || name.length === 0) {
		throw new TypeError(`${call}: a quota needs a name, for its keys`);
	}
	if (typeof definition.key !== 'function') {
		throw new TypeError(
			`${call}: "${name}" has no key function; it builds the rest of the key from the params`,
		);
	}
	if (!Number.isSafeInteger(cap) || cap < 1) {
		throw new TypeError(
			`${call}: "${name}" has a cap of ${cap}; it is a whole number of units, and must be at least 1`,
		);
	}
	const ok =
		window === 'utc-day' ||
		(typeof window === 'number' &&
			Number.isSafeInteger(window) &&
			window >= 1 &&
			window <= 10 * 365 * UTC_DAY_MS);
	if (!ok) {
		throw new TypeError(
			`${call}: "${name}" has a window of ${String(window)}; it is 'utc-day' or a whole number of milliseconds, at least 1`,
		);
	}
}

/**
 * Describes a quota. It talks to nothing: `bindQuota` needs a client.
 *
 * ```ts
 * export const aiDaily = defineQuota({
 * 	name: 'ai.cap',
 * 	key: (p: { workspaceId: string }) => p.workspaceId,
 * 	cap: 200,
 * 	window: 'utc-day',
 * });
 * ```
 */
export function defineQuota<P>(
	definition: QuotaDefinition<P>,
): QuotaDefinition<P> {
	checkQuota(definition, 'defineQuota');
	return Object.freeze({ ...definition });
}
