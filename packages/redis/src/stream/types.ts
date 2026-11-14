import type { z } from 'zod';
import type { Duration } from '../queue/duration';

/**
 * An append-only log on a Redis Stream: each entry is one value checked
 * against `schema`, kept under a cap, readable from any point and followed
 * live.
 */
export interface StreamDefinition<S extends z.ZodType, P> {
	/**
	 * Set by `defineStream`. It keeps a cache (whose `ttl` is in seconds) or
	 * any other definition with a `name`, a `key` and a `schema` from being
	 * bound as a stream.
	 */
	readonly kind: 'stream';
	/** The key's prefix. A stored key is `<name>:<key(params)>`. */
	readonly name: string;
	/** What an entry carries. Checked on `append` and again on every read. */
	readonly schema: S;
	/** The rest of the key, from whatever the log belongs to: a room, a job. */
	readonly key: (params: P) => string;
	/**
	 * The most entries a stream keeps: every `append` trims it to this (XADD
	 * `MAXLEN`). Without it a stream grows until it is trimmed by hand.
	 */
	readonly maxLen?: number | undefined;
	/**
	 * Trim with `~` (XADD `MAXLEN ~`): cheaper, and the stream may hold a few
	 * more than `maxLen` (Redis removes whole internal blocks). Off by default,
	 * so `maxLen` is exact.
	 */
	readonly approximate?: boolean | undefined;
	/**
	 * How long a stream lives after its last `append`: a number of
	 * milliseconds or `'30s'`, `'2h'`, `'7d'`. Without it a stream never
	 * expires on its own (see `expire`).
	 */
	readonly ttl?: Duration | undefined;
}

/** One entry: its id (`<ms>-<seq>`, ordered) and the value it carries. */
export interface StreamEntry<T> {
	readonly id: string;
	readonly data: T;
}

export interface RangeOptions {
	/**
	 * Lower bound: an entry id, `'-'` for the start (the default), or an id
	 * with a leading `(` to leave it out.
	 */
	from?: string;
	/** Upper bound: an entry id, `'+'` for the end (the default), or `(<id>`. */
	to?: string;
	/** At most this many entries. */
	count?: number;
	/** Newest first (XREVRANGE). `from` and `to` stay the lower and the upper bound. */
	reverse?: boolean;
}

export interface ReadOptions {
	/**
	 * Entries after this id, never including it. `'0'` reads from the start,
	 * `'$'` only what is appended after the call (it needs `block` to see
	 * anything). Required: a read never guesses where you were.
	 */
	after: string;
	/** At most this many entries per call. */
	count?: number;
	/**
	 * Wait up to this long when nothing is there yet (XREAD `BLOCK`), then
	 * resolve with `[]`. A number of milliseconds or `'5s'`. Without it the
	 * read returns at once. It must be at least 1 millisecond.
	 */
	block?: Duration;
}

export interface FollowOptions {
	/** Start after this id: `'0'` replays the whole stream first, `'$'` only what is new. */
	after: string;
	/** Entries fetched per round trip. Default 100. */
	count?: number;
	/** Ends the iteration, and drops the connection a pending wait is on. */
	signal?: AbortSignal;
}

export interface TrimOptions {
	/** Keep at most this many entries. Defaults to the definition's `maxLen`. */
	maxLen?: number;
	/** Drop every entry older than this id, instead. */
	minId?: string;
}

/** A stream bound to a client. */
export interface BoundStream<S extends z.ZodType, P> {
	readonly definition: StreamDefinition<S, P>;
	/** The key this would use, for a caller that needs the string itself. */
	keyFor(params: P): string;
	/**
	 * Adds an entry (XADD, under the definition's `maxLen`) and gives its id.
	 * When the definition has a `ttl`, the stream's expiry is set from now in
	 * the same step. A value the schema refuses throws `RedisError` `INVALID`
	 * and sends nothing.
	 */
	append(params: P, entry: z.input<S>): Promise<string>;
	/** Entries between two bounds (XRANGE, XREVRANGE). A missing stream is `[]`. */
	range(params: P, options?: RangeOptions): Promise<StreamEntry<z.output<S>>[]>;
	/**
	 * Entries after an id (XREAD), waiting for some when `block` is set. Never
	 * returns an entry twice if the next call starts `after` the last id seen.
	 * Blocks on its own connection, so the client stays free.
	 */
	read(params: P, options: ReadOptions): Promise<StreamEntry<z.output<S>>[]>;
	/**
	 * Every entry after an id, then each new one as it arrives: replay then
	 * follow, no gap and no duplicate. Ends when `signal` aborts or the loop
	 * is left. Holds one connection of its own until then.
	 */
	follow(
		params: P,
		options: FollowOptions,
	): AsyncGenerator<StreamEntry<z.output<S>>, void, undefined>;
	/** Trims by length or by id (XTRIM). Gives how many entries went. */
	trim(params: P, options?: TrimOptions): Promise<number>;
	/** Sets the stream's expiry from now (PEXPIRE). `false` when there is no such stream. */
	expire(params: P, ttl: Duration): Promise<boolean>;
	/** How many entries the stream holds (XLEN). */
	length(params: P): Promise<number>;
	/** Forgets the stream. `true` when something was there. */
	delete(params: P): Promise<boolean>;
}

/** What `defineStream` takes: a definition without the `kind` it sets. */
export type StreamInput<S extends z.ZodType, P> = Omit<
	StreamDefinition<S, P>,
	'kind'
>;
