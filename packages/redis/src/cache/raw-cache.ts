import type { RedisClient } from 'bun';
import { RedisError } from '../errors/redis-error';

/**
 * A cache of plain strings: no schema, no JSON, no default lifetime. The key
 * is `<name>:<key>`, as for `defineCache`, so the two can share a prefix
 * scheme (never a name).
 */
export interface RawCacheDefinition {
	/** The key's prefix. A stored key is `<name>:<key>`. */
	readonly name: string;
}

/** A raw cache bound to a client. */
export interface BoundRawCache {
	readonly definition: RawCacheDefinition;
	/** The key this would use, for a caller that needs the string itself. */
	keyFor(key: string): string;
	/** The string as it was stored, or `undefined` when it is not there. */
	get(key: string): Promise<string | undefined>;
	/**
	 * Stores it as it is. With `ttlMs` it expires after that many
	 * **milliseconds** (`PX`); without, it never expires and replaces any
	 * earlier expiry.
	 */
	set(
		key: string,
		value: string,
		options?: { ttlMs?: number | undefined },
	): Promise<void>;
	/** Forgets it. `true` when something was there. */
	delete(key: string): Promise<boolean>;
}

/**
 * Describes a raw string cache. It talks to nothing: `bindRawCache` needs a
 * client.
 *
 * ```ts
 * const pages = defineRawCache({ name: 'page' });
 * ```
 */
export function defineRawCache(
	definition: RawCacheDefinition,
): RawCacheDefinition {
	if (definition.name.length === 0) {
		throw new TypeError('defineRawCache: a cache needs a name, for its keys');
	}
	return Object.freeze({ ...definition });
}

/**
 * Binds a raw cache to a client. Values are stored and read back untouched,
 * so a string another writer left under the same key reads as itself.
 */
export function bindRawCache(
	client: RedisClient,
	definition: RawCacheDefinition,
): BoundRawCache {
	const keyFor = (key: string) => `${definition.name}:${key}`;
	return {
		definition,
		keyFor,
		async get(key) {
			return (await client.get(keyFor(key))) ?? undefined;
		},
		async set(key, value, options) {
			const full = keyFor(key);
			const ttlMs = options?.ttlMs; // `undefined` is left out: no expiry
			if (ttlMs === undefined) {
				await client.set(full, value);
				return;
			}
			if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
				throw new RedisError(
					'INVALID',
					full,
					`ttlMs is ${ttlMs}; it is a whole number of milliseconds above zero, ` +
						'or left out for an entry that never expires',
				);
			}
			await client.set(full, value, 'PX', ttlMs);
		},
		delete: async (key) => (await client.del(keyFor(key))) > 0,
	};
}
