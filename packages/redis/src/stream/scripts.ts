import { defineScript } from '../scripts/run-script';

/*
 * XADD and PEXPIRE in one step, so a crash between the two cannot leave a
 * stream that never expires.
 */

/**
 * ARGV: ttl (ms, 0 for none), then the XADD arguments after the key
 * (trimming, `*`, the fields). Returns the new entry's id.
 */
export const APPEND = defineScript(`
local id = redis.call('XADD', KEYS[1], unpack(ARGV, 2))
if tonumber(ARGV[1]) > 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return id
`);
