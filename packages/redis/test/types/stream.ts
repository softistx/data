/**
 * A stream is not a cache: both have a `name`, a `key` and a `schema`, but a
 * cache's `ttl` is in seconds and a stream's in milliseconds. Checked by
 * `tsc --noEmit`, never run.
 */
import { RedisClient } from 'bun';
import { z } from 'zod';
import { bindCache, bindStream, defineStream } from '../../src';
import { userCache } from '../fixtures';

const client = new RedisClient('redis://127.0.0.1:1');

const log = defineStream({
	name: 'log',
	schema: z.object({ n: z.number() }),
	key: (id: string) => id,
});

bindStream(client, log);
// @ts-expect-error a cache definition is not a stream definition
bindStream(client, userCache);
// @ts-expect-error a stream definition is not a cache definition
bindCache(client, log);
