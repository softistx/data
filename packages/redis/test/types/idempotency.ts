// What idempotency refuses. Checked by `bun check`, never run: a refusal
// that stops holding fails the typecheck on its unused directive.
import { RedisClient } from 'bun';
import { z } from 'zod';
import {
	type BoundIdempotency,
	bindCache,
	bindIdempotency,
	bindRateLimit,
	defineChannel,
	defineIdempotency,
	type GuardErrorCode,
	type Idempotent,
	publish,
} from '../../src';
import {
	chargeCard,
	createOrder,
	loginLimit,
	userCache,
	userCreated,
} from '../fixtures';

const client = new RedisClient('redis://127.0.0.1:1');
const orders = bindIdempotency(client, createOrder);
const charges = bindIdempotency(client, chargeCard);
const who = { user: 'u1', key: 'k1' };

// What comes back is the schema's output, `status` filled; what work returns
// is its input, where `status` may be left out.
const result: Promise<
	Idempotent<{ orderId: string; total: number; status: string }>
> = orders.run(who, () => ({ orderId: 'o1', total: 1 }));
void result;
const typed: BoundIdempotency<
	{ user: string; key: string },
	{ orderId: string; total: number; status: string },
	{ orderId: string; total: number; status?: string | undefined }
> = orders;
void typed;

// Work may be async, and a fingerprint may be bytes.
orders.run(who, async () => ({ orderId: 'o1', total: 1 }), {
	fingerprint: new Uint8Array([1, 2]),
});

// @ts-expect-error work returns what the schema accepts: `total` is a number
orders.run(who, () => ({ orderId: 'o1', total: '1' }));

// @ts-expect-error nor may it leave out a field without a default
orders.run(who, async () => ({ orderId: 'o1' }));

// @ts-expect-error a union's member must be one the schema has
charges.run('c1', () => ({ ok: false, chargeId: 'ch_1' }));

// @ts-expect-error a fingerprint is a string or bytes, not a number
orders.run(who, () => ({ orderId: 'o1', total: 1 }), { fingerprint: 42 });

// `wait` is a number of milliseconds, beside the fingerprint.
orders.run(who, () => ({ orderId: 'o1', total: 1 }), {
	fingerprint: 'body',
	wait: 2_000,
});

// @ts-expect-error `wait` is a number of milliseconds, not a duration string
orders.run(who, () => ({ orderId: 'o1', total: 1 }), { wait: '2s' });

// @ts-expect-error nor a flag: how long to wait is the caller's to say
orders.run(who, () => ({ orderId: 'o1', total: 1 }), { wait: true });

// @ts-expect-error there is no `timeout`: waiting for a running key is `wait`
orders.run(who, () => ({ orderId: 'o1', total: 1 }), { timeout: 2_000 });

// How long each command waits for Redis is `timeoutMs`, in milliseconds,
// and a value that may be missing passes as it is.
declare const maybeTimeout: number | undefined;
orders.run(who, () => ({ orderId: 'o1', total: 1 }), {
	timeoutMs: maybeTimeout,
	wait: 2_000,
});

// @ts-expect-error `timeoutMs` is a number of milliseconds, not a string
orders.run(who, () => ({ orderId: 'o1', total: 1 }), { timeoutMs: '50ms' });

// @ts-expect-error the params are the key function's: `key` is missing
orders.run({ user: 'u1' }, () => ({ orderId: 'o1', total: 1 }));

// @ts-expect-error nor a bare string
orders.forget('u1/k1');

// @ts-expect-error the value is read-only
(await orders.run(who, () => ({ orderId: 'o1', total: 1 }))).replayed = false;

// @ts-expect-error `ttl` is required: a result is kept for a stated time
defineIdempotency({ name: 'x', key: (id: string) => id, schema: z.string() });

// @ts-expect-error `schema` is required: a stored result is checked both ways
defineIdempotency({ name: 'x', key: (id: string) => id, ttl: 60 });

defineIdempotency({
	name: 'x',
	key: (id: string) => id,
	// @ts-expect-error `ttl` is a number of seconds, not a duration string
	ttl: '1d',
	schema: z.string(),
});

defineIdempotency({
	name: 'x',
	key: (id: string) => id,
	ttl: 60,
	// @ts-expect-error `lease` is a number of milliseconds, not a duration string
	lease: '10s',
	schema: z.string(),
});

defineIdempotency({
	name: 'x',
	key: (id: string) => id,
	ttl: 60,
	schema: z.string(),
	// @ts-expect-error there is no `timeout`: the in-flight marker is `lease`
	timeout: 5_000,
});

// @ts-expect-error a definition is frozen
createOrder.ttl = 60;

// @ts-expect-error an idempotent operation is not a rate limit
bindRateLimit(client, createOrder);

// @ts-expect-error a rate limit is not an idempotent operation
bindIdempotency(client, loginLimit);

// @ts-expect-error bindIdempotency needs a client first
bindIdempotency(createOrder);

// The idempotency codes are codes like the others.
const codes: GuardErrorCode[] = [
	'IN_PROGRESS',
	'MISMATCH',
	'INVALID',
	'LEASE_LOST',
];
void codes;

// The definitions of one package must not be assignable to each other: a
// cache and an idempotency share `name:key`, and bound to the wrong one they
// would write different Redis types under the same key (`WRONGTYPE`).

// @ts-expect-error an idempotency is not a cache: `lease` is `never` there
bindCache(client, createOrder);

// @ts-expect-error a cache is not an idempotency: it has no `lease`
bindIdempotency(client, userCache);

// @ts-expect-error a rate limit has no `ttl` or `schema`: not a cache
bindCache(client, loginLimit);

// @ts-expect-error nor an idempotency: no `limit`, no `per`
bindRateLimit(client, createOrder);

// @ts-expect-error nor is a cache a rate limit
bindRateLimit(client, userCache);

// @ts-expect-error a rate limit has no `schema`: not an idempotency
bindIdempotency(client, loginLimit);

// @ts-expect-error a rate limit is not a channel
void publish(client, loginLimit, {});

// @ts-expect-error nor is an idempotency: `ttl` is `never` on a channel
void publish(client, createOrder, {});

// @ts-expect-error a channel is not an idempotency: it has no `ttl` (a `key` selector does not make it one)
bindIdempotency(client, userCreated);

// @ts-expect-error a channel is not a rate limit
bindRateLimit(client, userCreated);

// A bound idempotency and a bound cache show their definition, read-only.
const lease: number = orders.definition.lease;
void lease;
// @ts-expect-error definition is readonly
orders.definition = createOrder;
const cached = bindCache(client, userCache);
const ttl: number = cached.definition.ttl;
void ttl;
// @ts-expect-error definition is readonly
cached.definition = userCache;

// A keyed channel is still a channel, and only a channel.
const roomChanged = defineChannel({
	name: 'room.changed',
	schema: z.object({ roomId: z.string() }),
	key: (change) => change.roomId,
});
void publish(client, roomChanged, { roomId: 'r1' });
// @ts-expect-error a keyed channel is not an idempotency
bindIdempotency(client, roomChanged);
// @ts-expect-error a keyed channel is not a rate limit
bindRateLimit(client, roomChanged);
// @ts-expect-error a keyed channel is not a cache
bindCache(client, roomChanged);
// @ts-expect-error an idempotency is not a keyed channel
void publish(client, createOrder, {});
