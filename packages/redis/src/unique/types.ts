import type { Duration } from '../queue/duration';

/**
 * Approximate distinct counts over one family of keys, on a Redis
 * HyperLogLog: about 12 KB per key whatever the number of items, with a
 * standard error of 0.81 %.
 */
export interface UniqueCounterDefinition<P> {
	/** The key's prefix. A stored key is `<name>:<key(params)>`. */
	readonly name: string;
	/** The rest of the key, from whatever is counted per: a day, an hour. */
	readonly key: (params: P) => string;
	/**
	 * How long a key lives after its last `add` or `merge`: a number of
	 * milliseconds or `'30s'`, `'2h'`, `'7d'`. Without it a key never expires.
	 */
	readonly ttl?: Duration | undefined;
}

/** A unique counter bound to a client. */
export interface BoundUniqueCounter<P> {
	/** The definition this was bound with. */
	readonly definition: UniqueCounterDefinition<P>;
	/** The key this would use, for a caller that needs the string itself. */
	keyFor(params: P): string;
	/**
	 * Adds items (PFADD). `true` when the estimate changed, so the items were
	 * not all seen before. An empty list only creates the key, and with a
	 * `ttl` gives it one. Each item is a non-empty string.
	 */
	add(params: P, ...items: string[]): Promise<boolean>;
	/**
	 * The estimated number of distinct items (PFCOUNT). With several params,
	 * the distinct items over all of them, counted as if merged and nothing
	 * stored. A key that does not exist counts 0.
	 */
	count(...params: [P, ...P[]]): Promise<number>;
	/**
	 * Merges the sources into `destination` (PFMERGE), which keeps what it
	 * already held, and gives the new estimate. Sources are left as they are.
	 * The destination gets the definition's `ttl`.
	 */
	merge(destination: P, ...sources: [P, ...P[]]): Promise<number>;
	/** Forgets a key. `true` when something was there. */
	delete(params: P): Promise<boolean>;
}
