import type { RedisClient } from 'bun';
import { GuardError } from '../errors/guard-error';
import { checkRateLimit } from './define-rate-limit';
import type { Rate } from './gcra';
import { runCheck } from './run-check';
import type {
	BoundRateLimit,
	LimitCallOptions,
	LimitResult,
	RateLimitDefinition,
} from './types';

/**
 * Binds a rate limit to a client.
 *
 * ```ts
 * const login = bindRateLimit(redis, loginLimit);
 * const result = await login.consume({ ip });
 * if (!result.allowed) return tooManyRequests(result.retryAfter);
 * ```
 *
 * Each check is one script on the server, timed by the server's clock, so
 * every process sharing the Redis shares the limit exactly — see `gcra.ts`.
 */
export function bindRateLimit<P>(
	client: RedisClient,
	definition: RateLimitDefinition<P>,
): BoundRateLimit<P> {
	checkRateLimit(definition, 'bindRateLimit');
	const { name, limit, per } = definition;
	const rate: Rate = { limit, per, burst: definition.burst ?? limit };
	const keyFor = (params: P) => `${name}:${definition.key(params)}`;

	const check = (
		call: string,
		params: P,
		cost: number,
		write: boolean,
		options: LimitCallOptions | undefined,
	): Promise<LimitResult> =>
		runCheck(client, call, name, keyFor(params), rate, cost, write, options);

	return {
		definition,
		keyFor,
		consume: (params, cost = 1, options) =>
			check('consume', params, cost, true, options),
		async enforce(params, cost = 1, options) {
			const result = await check('enforce', params, cost, true, options);
			if (result.allowed) return result;
			throw new GuardError(
				'RATE_LIMITED',
				name,
				`enforce on "${name}": the limit of ${limit} per ${per}ms is spent; ` +
					'retryAfter says when to try again',
				{ retryAfter: result.retryAfter },
			);
		},
		peek: (params, cost = 1, options) =>
			check('peek', params, cost, false, options),
		reset: async (params) => (await client.del(keyFor(params))) > 0,
	};
}
