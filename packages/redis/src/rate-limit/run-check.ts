import type { RedisClient } from 'bun';
import { GuardError } from '../errors/guard-error';
import { checkTimeout, timedOut, withinTimeout } from '../scripts/timeout';
import { checkRate, type Rate } from './gcra';
import type { LimitCallOptions, LimitResult } from './types';

/**
 * Refuses a cost that is not a whole number from `min` to the burst. A cost
 * can come from a request — the size of a batch, the rows an export asks
 * for — so this is a `GuardError` with a code, and the message quotes the
 * bounds, which are the code's, and never the cost, which may not be.
 */
function checkCost(
	call: string,
	name: string,
	cost: number,
	min: 0 | 1,
	burst: number,
): void {
	if (Number.isSafeInteger(cost) && cost >= min && cost <= burst) return;
	throw new GuardError(
		'COST',
		name,
		`${call} on "${name}": a cost must be a whole number from ${min} to the burst of ${burst}`,
	);
}

/**
 * One check, the implementation `bindRateLimit` and `consumeRateLimit`
 * share: the cost and the timeout refused before anything is sent, then the
 * script, waited for at most `options.timeoutMs`. `name` is what the errors
 * name; the stored `key` is never in them.
 */
export async function runCheck(
	client: RedisClient,
	call: string,
	name: string,
	key: string,
	rate: Rate,
	cost: number,
	write: boolean,
	options: LimitCallOptions | undefined,
): Promise<LimitResult> {
	checkCost(call, name, cost, write ? 1 : 0, rate.burst);
	const timeoutMs = checkTimeout(call, name, options?.timeoutMs);
	return await withinTimeout(
		checkRate(client, key, rate, cost, write),
		timeoutMs,
		(ms) =>
			timedOut(
				call,
				name,
				ms,
				write
					? 'the script may still run, and count this cost'
					: 'nothing was counted',
			),
	);
}
