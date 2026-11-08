import type { z } from 'zod';
import { toMs } from '../queue/duration';
import type { PresenceDefinition, PresenceInput } from './types';

/**
 * Describes a presence set: the members of a key, each with its own ttl.
 * It talks to nothing: `redis.presence.<name>` is what needs a client.
 *
 * ```ts
 * export const viewers = definePresence({
 * 	name: 'viewers',
 * 	key: (p: { contentId: string }) => p.contentId,
 * 	ttl: '30s',
 * 	schema: z.object({ name: z.string() }),
 * });
 * ```
 */
export function definePresence<P, S extends z.ZodType>(
	definition: PresenceInput<P, S>,
): PresenceDefinition<P, S> {
	if (definition.name.length === 0) {
		throw new TypeError(
			'definePresence: a presence needs a name, for its keys',
		);
	}
	if (toMs(definition.ttl, `definePresence: "${definition.name}" ttl`) < 1) {
		throw new TypeError(
			`definePresence: "${definition.name}" has a ttl of 0; it must be at least 1 millisecond`,
		);
	}
	return Object.freeze({ ...definition, presence: true as const });
}
