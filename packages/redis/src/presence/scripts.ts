import { defineScript } from '../scripts/run-script';

/*
 * Two keys per set, in one hash slot: `{<base>}:z` (a sorted set, member ->
 * expiry in epoch ms) and `{<base>}:h` (a hash, member -> JSON data). The
 * clock is the server's own (`TIME`), so processes with skewed clocks agree.
 * Every script prunes the lapsed members first, and ends by moving the keys'
 * own expiry to the latest member's, so an empty set leaves nothing behind.
 */

const PRUNE = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local lapsed = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now)
if #lapsed > 0 then
	redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
	for i = 1, #lapsed, 1000 do
		redis.call('HDEL', KEYS[2], unpack(lapsed, i, math.min(i + 999, #lapsed)))
	end
end
`;

const SETTLE = `
local last = redis.call('ZREVRANGE', KEYS[1], 0, 0, 'WITHSCORES')
if #last == 0 then
	redis.call('DEL', KEYS[1], KEYS[2])
else
	redis.call('PEXPIREAT', KEYS[1], last[2])
	redis.call('PEXPIREAT', KEYS[2], last[2])
end
`;

/** ARGV: member, ttl (ms), data (JSON). Returns 1 when added or changed, else 0. */
export const JOIN = defineScript(`${PRUNE}
local old = redis.call('HGET', KEYS[2], ARGV[1])
local known = redis.call('ZSCORE', KEYS[1], ARGV[1])
redis.call('ZADD', KEYS[1], now + ARGV[2], ARGV[1])
redis.call('HSET', KEYS[2], ARGV[1], ARGV[3])
${SETTLE}
if known and old == ARGV[3] then return 0 end
return 1
`);

/** ARGV: member, ttl (ms). Returns 1 when the member was there, else 0. */
export const REFRESH = defineScript(`${PRUNE}
if not redis.call('ZSCORE', KEYS[1], ARGV[1]) then
	${SETTLE}
	return 0
end
redis.call('ZADD', KEYS[1], 'XX', now + ARGV[2], ARGV[1])
${SETTLE}
return 1
`);

/** ARGV: member. Returns 1 when the member was there, else 0. */
export const LEAVE = defineScript(`${PRUNE}
local removed = redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('HDEL', KEYS[2], ARGV[1])
${SETTLE}
return removed
`);

/** No ARGV. Returns member, expiry, data (JSON) for each, flat. */
export const LIST = defineScript(`${PRUNE}
local rows = redis.call('ZRANGE', KEYS[1], 0, -1, 'WITHSCORES')
local out = {}
for i = 1, #rows, 2 do
	out[#out + 1] = rows[i]
	out[#out + 1] = rows[i + 1]
	out[#out + 1] = redis.call('HGET', KEYS[2], rows[i]) or ''
end
${SETTLE}
return out
`);
