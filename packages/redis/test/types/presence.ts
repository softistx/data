// What presence promises and refuses. Checked by `tsc --noEmit`, never run.
import { defineRedis, localPresence, openRedis } from '../../src';
import * as presence from '../wiring/presence';

const redis = await openRedis(defineRedis({ uri: 'redis://x', presence }));

await redis.presence.viewers.join({ doc: 'd' }, 'u1', { name: 'Ada' });
const listed = await redis.presence.viewers.list({ doc: 'd' });
const color: string | undefined = listed[0]?.data.color;
const expires: number | undefined = listed[0]?.expiresAt;
const typed: boolean = await redis.presence.typists.refresh('d', 'u1');
const changed: boolean = (await redis.presence.typists.leave('d', 'u1'))
	.changed;

// @ts-expect-error the params are the key function's
await redis.presence.viewers.list('d');
// @ts-expect-error the data is the schema's
await redis.presence.viewers.join({ doc: 'd' }, 'u1', { name: 1 });
// @ts-expect-error a presence is not a cache
redis.cache.viewers;

const local = localPresence({ presence });
await local.presence.typists.join('d', 'u1', { name: 'Ada' });

export { changed, color, expires, typed };
