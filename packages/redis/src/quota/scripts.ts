import { defineScript } from '../scripts/run-script';

/**
 * The window comes from the server's clock (`TIME`), so every process agrees
 * on where a day ends. The stored key is `<base>:<period>`; it lives until
 * the end of the next window, so a refund just after the boundary finds it.
 *
 * KEYS[1] base · ARGV: cost, cap, size (ms), write (1 | 0)
 * Reply: { allowed, used, resetAfter, period }
 */
export const RESERVE = defineScript(`
	local t = redis.call('TIME')
	local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
	local cost, cap, size = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
	local period = math.floor(now / size)
	local key = KEYS[1] .. ':' .. period
	local resetAfter = (period + 1) * size - now
	local used = tonumber(redis.call('GET', key) or '0')
	if used + cost > cap then
		return {0, used, resetAfter, period}
	end
	if ARGV[4] == '1' then
		used = redis.call('INCRBY', key, cost)
		redis.call('PEXPIRE', key, resetAfter + size)
	end
	return {1, used, resetAfter, period}
`);

/**
 * KEYS[1] base · ARGV: cost, period (or '' for the current one), size (ms)
 */
export const RELEASE = defineScript(`
	local period = ARGV[2]
	if period == '' then
		local t = redis.call('TIME')
		local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
		period = math.floor(now / tonumber(ARGV[3]))
	end
	local key = KEYS[1] .. ':' .. period
	if redis.call('EXISTS', key) == 0 then return 0 end
	local n = redis.call('DECRBY', key, tonumber(ARGV[1]))
	if n < 0 then
		redis.call('SET', key, 0, 'KEEPTTL')
		n = 0
	end
	return n
`);

/** KEYS[1] base · ARGV: size (ms). Deletes the current window's count. */
export const RESET = defineScript(`
	local t = redis.call('TIME')
	local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
	return redis.call('DEL', KEYS[1] .. ':' .. math.floor(now / tonumber(ARGV[1])))
`);
