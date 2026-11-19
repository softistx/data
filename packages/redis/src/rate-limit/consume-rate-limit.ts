import type { RedisClient } from 'bun';
import { checkRateValues } from './define-rate-limit';
import type { Rate } from './gcra';
import { runCheck } from './run-check';
import type { CallLimit, LimitResult } from './types';

/**
 * Counts one call against a rate limit whose policy is given **per call**,
 * for a caller whose limit is not known at import (a store behind a
 * framework's `consume(key, { limit, windowMs })`). Nothing is defined or
 * bound: the key is the whole stored key, spelled by the caller.
 *
 * ```ts
 * const result = await consumeRateLimit(client, {
 * 	key: `api:${userId}`,
 * 	limit: 100,
 * 	per: 60_000, // milliseconds
 * });
 * if (!result.allowed) return tooManyRequests(result.retryAfter);
 * ```
 *
 * It is the same script as `bindRateLimit(…).consume` — GCRA in exact
 * integers, timed by the server — and answers the same `LimitResult`. Two
 * calls on one key must pass the same `limit`, `per` and `burst`: the bucket
 * stores the time and how far ahead it is, not its policy, so a changed
 * policy reads the same state at another rate.
 *
 * A policy that could never work (`limit` or `per` not a whole number of 1
 * or more, an empty key) is a bare `TypeError`; a bad `cost` is a
 * `GuardError` `COST`; a spent deadline is `GuardError` `TIMEOUT`. These
 * name the call's `name` (default `'per-call limit'`), never the key.
 */
export async function consumeRateLimit(
	client: RedisClient,
	call: CallLimit,
): Promise<LimitResult> {
	const { key, limit, per, burst, cost = 1, timeoutMs } = call;
	const name = call.name ?? 'per-call limit';
	if (typeof key !== 'string' || key.length === 0) {
		throw new TypeError('consumeRateLimit: a rate limit needs a key');
	}
	checkRateValues('consumeRateLimit', 'the call', limit, per, burst);
	const rate: Rate = { limit, per, burst: burst ?? limit };
	return await runCheck(
		client,
		'consumeRateLimit',
		name,
		key,
		rate,
		cost,
		true,
		{ timeoutMs },
	);
}
