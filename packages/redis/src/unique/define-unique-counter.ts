import { toMs } from '../queue/duration';
import type { UniqueCounterDefinition } from './types';

/** The checks `defineUniqueCounter` makes, shared with `bindUniqueCounter`. */
export function checkUniqueCounter<P>(
	definition: UniqueCounterDefinition<P>,
	call: string,
): void {
	const { name } = definition;
	if (typeof name !== 'string' || name.length === 0) {
		throw new TypeError(`${call}: a unique counter needs a name, for its keys`);
	}
	if (typeof definition.key !== 'function') {
		throw new TypeError(
			`${call}: "${name}" has no key function; it builds the rest of the key from the params`,
		);
	}
	if (
		definition.ttl !== undefined &&
		toMs(definition.ttl, `${call}: "${name}" ttl`) < 1
	) {
		throw new TypeError(
			`${call}: "${name}" has a ttl of 0; it must be at least 1 millisecond`,
		);
	}
}

/**
 * Describes a unique counter. It talks to nothing: `bindUniqueCounter` needs
 * a client.
 *
 * ```ts
 * export const dailyUsers = defineUniqueCounter({
 * 	name: 'uniques.users',
 * 	key: (p: { day: string }) => p.day,
 * 	ttl: '40d',
 * });
 * ```
 */
export function defineUniqueCounter<P>(
	definition: UniqueCounterDefinition<P>,
): UniqueCounterDefinition<P> {
	checkUniqueCounter(definition, 'defineUniqueCounter');
	return Object.freeze({ ...definition });
}
