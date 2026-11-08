import type { z } from 'zod';
import type { DefinitionView } from '../definition-view';
import type { Duration } from '../queue/duration';

/**
 * Who is present at one thing: what the set is called, how its key is built
 * from the parameters that identify it, how long a member stays without a
 * sign of life, and the shape of the data each member carries.
 *
 * The key is a **function**, as a cache's is, so a renamed parameter is a
 * compile error.
 */
export interface PresenceDefinition<P, S extends z.ZodType> {
	/** The keys' prefix. The members of one key live under `{<name>:<key>}`. */
	readonly name: string;
	/** The rest of the key, from whatever the members are present at. */
	readonly key: (params: P) => string;
	/** How long a member stays without `join` or `refresh`. */
	readonly ttl: Duration;
	/** What each member carries. Checked on the way in *and* on the way out. */
	readonly schema: S;
	/**
	 * The marker `definePresence` sets, which tells the definition from a
	 * cache: both have a `name`, a `key`, a `ttl` and a `schema`.
	 */
	readonly presence: true;
}

/** What `definePresence` takes: the definition without its marker. */
export type PresenceInput<P, S extends z.ZodType> = Omit<
	PresenceDefinition<P, S>,
	'presence'
>;

/** One member of a presence set, as `list` gives it. */
export interface PresenceMember<T> {
	readonly member: string;
	readonly data: T;
	/** When the member lapses without a refresh, in epoch milliseconds. */
	readonly expiresAt: number;
}

/** A presence set bound to a client (or to this process, for `localPresence`). */
export interface BoundPresence<P, T, I = T> {
	/** The definition this was bound with; wired, it carries the prefix in its name. */
	readonly definition: DefinitionView<
		PresenceDefinition<P, z.ZodType<T, I>>,
		P
	>;
	/** The base of the keys this would use, for a caller that needs the string itself. */
	keyFor(params: P): string;
	/**
	 * Adds the member, or replaces its data, and (re)starts its ttl: the
	 * definition's, or the one given here. `changed` is `true` when the
	 * member was not there or its data differs.
	 */
	join(
		params: P,
		member: string,
		data: I,
		options?: { ttl?: Duration },
	): Promise<{ changed: boolean }>;
	/**
	 * Restarts the member's ttl (the definition's). `false` when it is not
	 * there: it lapsed or never joined, and `join` is what brings it back.
	 */
	refresh(params: P, member: string): Promise<boolean>;
	/** Removes the member. `changed` is `true` when it was there. */
	leave(params: P, member: string): Promise<{ changed: boolean }>;
	/**
	 * The members that have not lapsed, oldest expiry first. The lapsed ones
	 * are removed in the same step. A stored value that no longer matches the
	 * schema is left out.
	 */
	list(params: P): Promise<PresenceMember<T>[]>;
}
