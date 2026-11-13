import type { RedisClient } from 'bun';
import { toMs } from '../queue/duration';
import { runScript } from '../scripts/run-script';
import { checkUniqueCounter } from './define-unique-counter';
import { ADD, MERGE } from './scripts';
import type { BoundUniqueCounter, UniqueCounterDefinition } from './types';

/** Items per script call, under Lua's limit on the arguments of `unpack`. */
const CHUNK = 1000;

/**
 * Binds a unique counter to a client.
 *
 * ```ts
 * const users = bindUniqueCounter(client, dailyUsers);
 * await users.add({ day: '2026-01-01' }, 'user-1', 'user-2');
 * await users.count({ day: '2026-01-01' }); // 2
 * await users.merge({ day: 'week' }, { day: '2026-01-01' }, { day: '2026-01-02' });
 * ```
 *
 * Each `add` chunk and each `merge` is one script on the server, so the key
 * and its expiry are never separated.
 */
export function bindUniqueCounter<P>(
	client: RedisClient,
	definition: UniqueCounterDefinition<P>,
): BoundUniqueCounter<P> {
	checkUniqueCounter(definition, 'bindUniqueCounter');
	const { name } = definition;
	const ttlMs =
		definition.ttl === undefined
			? 0
			: toMs(definition.ttl, `bindUniqueCounter: "${name}" ttl`);
	const keyFor = (params: P) => `${name}:${definition.key(params)}`;

	return {
		definition,
		keyFor,
		async add(params, ...items) {
			for (const item of items) {
				if (typeof item !== 'string' || item.length === 0) {
					throw new TypeError(
						`add on "${name}": an item is a non-empty string, got ${item === '' ? 'an empty string' : typeof item}`,
					);
				}
			}
			const key = keyFor(params);
			let changed = false;
			for (let i = 0; i === 0 || i < items.length; i += CHUNK) {
				const reply = await runScript(
					client,
					ADD,
					[key],
					[ttlMs, ...items.slice(i, i + CHUNK)],
				);
				if (Number(reply) === 1) changed = true;
			}
			return changed;
		},
		async count(...params) {
			if (params.length === 0) {
				throw new TypeError(`count on "${name}": give at least one key`);
			}
			return Number(await client.send('PFCOUNT', params.map(keyFor)));
		},
		async merge(destination, ...sources) {
			if (sources.length === 0) {
				throw new TypeError(`merge on "${name}": give at least one source`);
			}
			const reply = await runScript(
				client,
				MERGE,
				[keyFor(destination), ...sources.map(keyFor)],
				[ttlMs],
			);
			return Number(reply);
		},
		async delete(params) {
			return Number(await client.send('DEL', [keyFor(params)])) > 0;
		},
	};
}
