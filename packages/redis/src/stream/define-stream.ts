import type { z } from 'zod';
import { toMs } from '../queue/duration';
import type { StreamDefinition, StreamInput } from './types';

/** The checks `defineStream` makes, shared with `bindStream`. */
export function checkStream<S extends z.ZodType, P>(
	definition: StreamInput<S, P>,
	call: string,
): void {
	const { name } = definition;
	if (typeof name !== 'string' || name.length === 0) {
		throw new TypeError(`${call}: a stream needs a name, for its keys`);
	}
	if (definition.schema === undefined) {
		throw new TypeError(`${call}: "${name}" has no schema for its entries`);
	}
	if (typeof definition.key !== 'function') {
		throw new TypeError(
			`${call}: "${name}" has no key function; it builds the rest of the key from the params`,
		);
	}
	if (
		definition.maxLen !== undefined &&
		(!Number.isSafeInteger(definition.maxLen) || definition.maxLen < 1)
	) {
		throw new TypeError(
			`${call}: "${name}" has a maxLen of ${definition.maxLen}; it is a whole number of entries, at least 1`,
		);
	}
	if (definition.approximate === true && definition.maxLen === undefined) {
		throw new TypeError(`${call}: "${name}" is approximate without a maxLen`);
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
 * Describes a stream. It talks to nothing: `bindStream` needs a client.
 *
 * ```ts
 * export const roomLog = defineStream({
 * 	name: 'rooms.log',
 * 	schema: z.object({ user: z.string(), text: z.string() }),
 * 	key: (p: { room: string }) => p.room,
 * 	maxLen: 10_000,
 * 	ttl: '7d',
 * });
 * ```
 */
export function defineStream<S extends z.ZodType, P>(
	definition: StreamInput<S, P>,
): StreamDefinition<S, P> {
	checkStream(definition, 'defineStream');
	return Object.freeze({ ...definition, kind: 'stream' as const });
}
