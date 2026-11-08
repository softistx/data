/** The length of a `'utc-day'` window, in milliseconds. */
export const UTC_DAY_MS = 86_400_000;

/**
 * One quota: how many units a key may use in each calendar window.
 *
 * Unlike a rate limit, whose bucket refills continuously, a quota counts in
 * windows that start on the epoch's multiples of their length: a `'utc-day'`
 * window ends at 00:00 UTC for everybody, and its count starts again at 0.
 */
export interface QuotaDefinition<P> {
	/** The key's prefix. A stored key is `<name>:<key(params)>:<period>`. */
	readonly name: string;
	/** The rest of the key, from whatever is counted: a workspace, a user. */
	readonly key: (params: P) => string;
	/** How many units one window allows. A whole number, at least 1. */
	readonly cap: number;
	/**
	 * The window: `'utc-day'`, or a length **in milliseconds** (a whole
	 * number, at least 1) aligned on the epoch.
	 */
	readonly window: 'utc-day' | number;
}

/**
 * What a call found. `resetAfter` is a **delay in milliseconds** measured on
 * the Redis server's clock, never a date.
 */
export interface QuotaResult {
	/** Whether the cost fitted — and, for `reserve`, was counted. */
	readonly allowed: boolean;
	/** The definition's cap. */
	readonly cap: number;
	/** Units counted in this window, including this call's if it was allowed. */
	readonly used: number;
	/** `cap - used`, never below 0. */
	readonly remaining: number;
	/** Milliseconds until this window ends and the count starts again. */
	readonly resetAfter: number;
	/**
	 * The window's number (the server's time divided by the window, rounded
	 * down). Give it back to `release`, so a refund after the boundary does
	 * not take a unit from the new window.
	 */
	readonly period: number;
}

/** Options for one call. */
export interface QuotaCallOptions {
	/**
	 * How long to wait for Redis, **in milliseconds**, before rejecting with
	 * `GuardError` `TIMEOUT`. A whole number of 1 or more. The script is sent
	 * all the same: a `reserve` that timed out may still have counted.
	 */
	timeoutMs?: number | undefined;
}

/** Options for `release`. */
export interface QuotaReleaseOptions extends QuotaCallOptions {
	/** How many units to give back. Default 1; use the cost that was reserved. */
	cost?: number | undefined;
	/**
	 * The `period` of the reservation. Default: the current window. A refund
	 * of a window already over still lands in that window.
	 */
	period?: number | undefined;
}

/** A quota bound to a client. */
export interface BoundQuota<P> {
	/** The definition this was bound with. */
	readonly definition: QuotaDefinition<P>;
	/** The key prefix this uses (without the period), for a caller that needs it. */
	keyFor(params: P): string;
	/**
	 * Counts `cost` units (default 1) if they fit in what is left of this
	 * window. A refusal counts nothing.
	 */
	reserve(
		params: P,
		cost?: number,
		options?: QuotaCallOptions,
	): Promise<QuotaResult>;
	/** As `reserve`, but throws `GuardError` `QUOTA_EXCEEDED` when it does not fit. */
	enforce(
		params: P,
		cost?: number,
		options?: QuotaCallOptions,
	): Promise<QuotaResult>;
	/** Counts nothing: whether `cost` (default 1, or 0) would fit now. */
	peek(
		params: P,
		cost?: number,
		options?: QuotaCallOptions,
	): Promise<QuotaResult>;
	/** Gives units back to the window they were reserved in; never below 0. */
	release(params: P, options?: QuotaReleaseOptions): Promise<void>;
	/** Empties the current window's count. Whether there was one. */
	reset(params: P): Promise<boolean>;
}
