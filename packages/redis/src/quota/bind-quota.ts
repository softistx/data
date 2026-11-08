import type { RedisClient } from 'bun';
import { GuardError } from '../errors/guard-error';
import { runScript } from '../scripts/run-script';
import { checkTimeout, timedOut, withinTimeout } from '../scripts/timeout';
import { checkQuota, windowMs } from './define-quota';
import { RELEASE, RESERVE, RESET } from './scripts';
import type {
	BoundQuota,
	QuotaCallOptions,
	QuotaDefinition,
	QuotaResult,
} from './types';

/** Refuses a cost that is not a whole number from `min` to the cap. */
function checkCost(
	call: string,
	name: string,
	cost: number,
	min: 0 | 1,
	cap: number,
): void {
	if (Number.isSafeInteger(cost) && cost >= min && cost <= cap) return;
	throw new GuardError(
		'COST',
		name,
		`${call} on "${name}": a cost must be a whole number from ${min} to the cap of ${cap}`,
	);
}

/**
 * Binds a quota to a client.
 *
 * ```ts
 * const ai = bindQuota(redis, aiDaily);
 * const held = await ai.reserve({ workspaceId });
 * if (!held.allowed) return paymentRequired(held.resetAfter);
 * try { await callProvider(); } catch (e) { await ai.release({ workspaceId }, { period: held.period }); throw e; }
 * ```
 *
 * Each call is one script on the server, so the check and the count cannot
 * be separated by another process.
 */
export function bindQuota<P>(
	client: RedisClient,
	definition: QuotaDefinition<P>,
): BoundQuota<P> {
	checkQuota(definition, 'bindQuota');
	const { name, cap } = definition;
	const size = windowMs(definition);
	const keyFor = (params: P) => `${name}:${definition.key(params)}`;

	const check = async (
		call: string,
		params: P,
		cost: number,
		write: boolean,
		options: QuotaCallOptions | undefined,
	): Promise<QuotaResult> => {
		checkCost(call, name, cost, write ? 1 : 0, cap);
		const timeoutMs = checkTimeout(call, name, options?.timeoutMs);
		const reply = (await withinTimeout(
			runScript(
				client,
				RESERVE,
				[keyFor(params)],
				[cost, cap, size, write ? 1 : 0],
			),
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
		)) as [number, number, number, number];
		const [allowed, used, resetAfter, period] = reply;
		return {
			allowed: allowed === 1,
			cap,
			used,
			remaining: Math.max(0, cap - used),
			resetAfter,
			period,
		};
	};

	return {
		definition,
		keyFor,
		reserve: (params, cost = 1, options) =>
			check('reserve', params, cost, true, options),
		async enforce(params, cost = 1, options) {
			const result = await check('enforce', params, cost, true, options);
			if (result.allowed) return result;
			throw new GuardError(
				'QUOTA_EXCEEDED',
				name,
				`enforce on "${name}": the cap of ${cap} is spent for this window; ` +
					'retryAfter says when it ends',
				{ retryAfter: result.resetAfter },
			);
		},
		peek: (params, cost = 1, options) =>
			check('peek', params, cost, false, options),
		async release(params, options) {
			const cost = options?.cost ?? 1;
			checkCost('release', name, cost, 1, cap);
			const period = options?.period;
			if (period !== undefined && !Number.isSafeInteger(period)) {
				throw new TypeError(
					`release on "${name}": period is the whole number a reserve gave back`,
				);
			}
			const timeoutMs = checkTimeout('release', name, options?.timeoutMs);
			await withinTimeout(
				runScript(
					client,
					RELEASE,
					[keyFor(params)],
					[cost, period === undefined ? '' : String(period), size],
				),
				timeoutMs,
				(ms) =>
					timedOut(
						'release',
						name,
						ms,
						'the script may still run, and give the units back',
					),
			);
		},
		async reset(params) {
			const reply = await runScript(client, RESET, [keyFor(params)], [size]);
			return Number(reply) > 0;
		},
	};
}
