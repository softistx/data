import { defineScript } from '../scripts/run-script';

/*
 * PFADD and PFMERGE with the key's expiry set in the same step, so a crash
 * between the two cannot leave a key that never expires.
 */

/** ARGV: ttl (ms, 0 for none), then the items. Returns 1 when the estimate changed. */
export const ADD = defineScript(`
local changed = redis.call('PFADD', KEYS[1], unpack(ARGV, 2))
if tonumber(ARGV[1]) > 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return changed
`);

/** KEYS: destination, then the sources. ARGV: ttl (ms, 0 for none). Returns the new estimate. */
export const MERGE = defineScript(`
redis.call('PFMERGE', unpack(KEYS))
if tonumber(ARGV[1]) > 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return redis.call('PFCOUNT', KEYS[1])
`);
