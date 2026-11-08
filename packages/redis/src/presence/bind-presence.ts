import type { RedisClient } from 'bun';
import type { z } from 'zod';
import { RedisError } from '../errors/redis-error';
import { type Duration, toMs } from '../queue/duration';
import { runScript } from '../scripts/run-script';
import { JOIN, LEAVE, LIST, REFRESH } from './scripts';
import type {
	BoundPresence,
	PresenceDefinition,
	PresenceMember,
} from './types';

/** The member name, checked the same way by both transports. */
export function checkMember(
	base: string,
	member: unknown,
): asserts member is string {
	if (typeof member !== 'string' || member.length === 0) {
		throw new TypeError(
			`presence "${base}": a member is a non-empty string, got ${JSON.stringify(member)}`,
		);
	}
}

/** The ttl of one call in ms, refusing zero and what is not a duration. */
export function ttlOf(base: string, ttl: Duration): number {
	const ms = toMs(ttl, `presence "${base}" ttl`);
	if (ms < 1) {
		throw new TypeError(
			`presence "${base}": a ttl of 0 would add a member that has already lapsed`,
		);
	}
	return ms;
}

/** The data of a member as the schema gives it, or the `INVALID` refusal. */
export function checkedData(
	definition: PresenceDefinition<never, z.ZodType>,
	base: string,
	data: unknown,
): unknown {
	const result = definition.schema.safeParse(data);
	if (!result.success) {
		throw new RedisError(
			'INVALID',
			base,
			`This member's data does not match the schema "${definition.name}" stores: ` +
				result.error.issues.map((issue) => issue.message).join('; '),
			{ cause: result.error },
		);
	}
	return result.data;
}

/** The stored JSON as a value of the schema, or `undefined` when it is not one. */
export function readData(
	definition: PresenceDefinition<never, z.ZodType>,
	raw: string,
): { value: unknown } | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}
	const result = definition.schema.safeParse(parsed);
	return result.success ? { value: result.data } : undefined;
}

/**
 * Binds a presence definition to a client.
 *
 * ```ts
 * const viewers = bindPresence(redis.client, viewersDefinition);
 * await viewers.join({ contentId }, userId, { name: 'Ada' });
 * const here = await viewers.list({ contentId });
 * ```
 *
 * Each call is one Lua script, so a member is never half-added and the lapsed
 * ones are removed in the call that notices them.
 */
export function bindPresence<P, S extends z.ZodType>(
	client: RedisClient,
	definition: PresenceDefinition<P, S>,
): BoundPresence<P, z.output<S>, z.input<S>> {
	const loose = definition as PresenceDefinition<never, z.ZodType>;
	const keyFor = (params: P) => `${definition.name}:${definition.key(params)}`;
	/** Both keys carry the base as their hash tag: one slot, one script. */
	const keysOf = (base: string) => [`{${base}}:z`, `{${base}}:h`];
	const defaultTtl = ttlOf(definition.name, definition.ttl);

	return {
		definition: definition as unknown as BoundPresence<
			P,
			z.output<S>,
			z.input<S>
		>['definition'],
		keyFor,
		async join(params, member, data, options) {
			const base = keyFor(params);
			checkMember(base, member);
			const ttl =
				options?.ttl === undefined ? defaultTtl : ttlOf(base, options.ttl);
			const stored = JSON.stringify(checkedData(loose, base, data));
			const changed = await runScript(client, JOIN, keysOf(base), [
				member,
				ttl,
				stored,
			]);
			return { changed: changed === 1 };
		},
		async refresh(params, member) {
			const base = keyFor(params);
			checkMember(base, member);
			return (
				(await runScript(client, REFRESH, keysOf(base), [
					member,
					defaultTtl,
				])) === 1
			);
		},
		async leave(params, member) {
			const base = keyFor(params);
			checkMember(base, member);
			return {
				changed: (await runScript(client, LEAVE, keysOf(base), [member])) === 1,
			};
		},
		async list(params) {
			const base = keyFor(params);
			const flat = (await runScript(
				client,
				LIST,
				keysOf(base),
				[],
			)) as string[];
			const members: PresenceMember<z.output<S>>[] = [];
			for (let i = 0; i < flat.length; i += 3) {
				const read = readData(loose, flat[i + 2] as string);
				if (read === undefined) continue;
				members.push({
					member: flat[i] as string,
					data: read.value as z.output<S>,
					expiresAt: Number(flat[i + 1]),
				});
			}
			return members;
		},
	};
}
