import type { z } from 'zod';
import { isPresence } from '../wiring/config/kinds';
import type { PresenceScope } from '../wiring/scope-types';
import { checkedData, checkMember, readData, ttlOf } from './bind-presence';
import type {
	BoundPresence,
	PresenceDefinition,
	PresenceMember,
} from './types';

/** What `localPresence` gives back: the bound sets, and one `close`. */
export interface LocalPresence<Pr> {
	/** The same surface a Redis's `presence` has: `join`, `refresh`, `leave`, `list`. */
	readonly presence: PresenceScope<Pr>;
	/** Forgets every member of every set. Idempotent. */
	close(): Promise<void>;
}

type Entry = { json: string; expiresAt: number };

/** One presence definition on an in-process map: no client, no connection. */
function localSet(
	definition: PresenceDefinition<never, z.ZodType>,
	sets: Set<Map<string, Map<string, Entry>>>,
): BoundPresence<unknown, unknown> {
	const keys = new Map<string, Map<string, Entry>>();
	sets.add(keys);
	const defaultTtl = ttlOf(definition.name, definition.ttl);
	const keyFor = (params: unknown) =>
		`${definition.name}:${(definition.key as (p: unknown) => string)(params)}`;
	/** The live members of one key, the lapsed ones removed. */
	const live = (base: string) => {
		const members = keys.get(base) ?? new Map<string, Entry>();
		const now = Date.now();
		for (const [member, entry] of members) {
			if (entry.expiresAt <= now) members.delete(member);
		}
		if (members.size === 0) keys.delete(base);
		else keys.set(base, members);
		return members;
	};
	return {
		definition: definition as never,
		keyFor,
		async join(params, member, data, options) {
			const base = keyFor(params);
			checkMember(base, member);
			const ttl =
				options?.ttl === undefined ? defaultTtl : ttlOf(base, options.ttl);
			const json = JSON.stringify(checkedData(definition, base, data));
			live(base);
			const members = keys.get(base) ?? new Map<string, Entry>();
			const old = members.get(member);
			members.set(member, { json, expiresAt: Date.now() + ttl });
			keys.set(base, members);
			return { changed: old === undefined || old.json !== json };
		},
		async refresh(params, member) {
			const base = keyFor(params);
			checkMember(base, member);
			const entry = live(base).get(member);
			if (!entry) return false;
			entry.expiresAt = Date.now() + defaultTtl;
			return true;
		},
		async leave(params, member) {
			const base = keyFor(params);
			checkMember(base, member);
			const members = live(base);
			const changed = members.delete(member);
			live(base);
			return { changed };
		},
		async list(params) {
			const out: PresenceMember<unknown>[] = [];
			const sorted = [...live(keyFor(params))].sort(
				(a, b) =>
					a[1].expiresAt - b[1].expiresAt ||
					(a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
			);
			for (const [member, entry] of sorted) {
				const read = readData(definition, entry.json);
				if (read)
					out.push({ member, data: read.value, expiresAt: entry.expiresAt });
			}
			return out;
		},
	};
}

/**
 * The presence sets of a module, kept in this process: the same surface as
 * `redis.presence`, for a test or a deployment without Redis. Members do not
 * leave the process, and a set is shared by nobody.
 *
 * ```ts
 * import * as presence from './presence';
 * const local = localPresence({ presence });
 * await local.presence.viewers.join({ contentId }, 'u1', { name: 'Ada' });
 * ```
 */
export function localPresence<Pr extends object>(options: {
	presence: Pr;
}): LocalPresence<Pr> {
	const sets = new Set<Map<string, Map<string, Entry>>>();
	const bound: Record<string, unknown> = {};
	for (const [name, value] of Object.entries(options.presence)) {
		if (!isPresence(value)) continue;
		bound[name] = localSet(value, sets);
	}
	return {
		presence: Object.freeze(bound) as PresenceScope<Pr>,
		async close() {
			for (const keys of sets) keys.clear();
		},
	};
}
