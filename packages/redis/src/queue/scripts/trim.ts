import type { QueueDefinition } from '../types/queue';

/**
 * `trim(zkey, now, age, count)`: drops what a retention rule no longer keeps
 * from `zkey` (`completed` or `failed`): first the ids older than `age` ms,
 * then the oldest beyond `count` (`-1` for no count), deleting their hashes.
 * At most 100 removals per call, so a backlog is trimmed over many calls and
 * none is slowed by it. A settle trims the set it adds to; every claim trims
 * both by age, so a job past its age goes on a queue where nothing else
 * finishes. With nothing to drop and no count it is one `ZRANGEBYSCORE`.
 * The including script defines `local prefix` (the job-key prefix) first.
 */
export const TRIM_FN = `
local function trim(zkey, now, age, count)
	local left = 100
	local function drop(ids)
		for _, id in ipairs(ids) do
			redis.call('DEL', prefix .. id)
			redis.call('ZREM', zkey, id)
		end
		left = left - #ids
	end
	drop(redis.call('ZRANGEBYSCORE', zkey, '-inf', '(' .. string.format('%d', now - age), 'LIMIT', 0, left))
	if count >= 0 and left > 0 then
		local excess = redis.call('ZCARD', zkey) - count
		if excess > 0 then
			drop(redis.call('ZRANGE', zkey, 0, math.min(excess, left) - 1))
		end
	end
end
`;

/**
 * The two ages a claim trims by, as ARGV takes them: `completed`'s (0 for
 * `keepCompleted: false`, which drops what an older definition kept) and
 * `failed`'s, in ms. `-1` trims nothing, for a caller with no definition.
 */
export function retentionArgs(
	retention:
		| Pick<QueueDefinition<never>, 'keepCompleted' | 'keepFailed'>
		| undefined,
): [completedAge: number, failedAge: number] {
	if (!retention) return [-1, -1];
	const { keepCompleted, keepFailed } = retention;
	return [keepCompleted === false ? 0 : keepCompleted.age, keepFailed];
}
