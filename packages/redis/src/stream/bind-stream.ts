import type { RedisClient } from 'bun';
import type { z } from 'zod';
import { RedisError } from '../errors/redis-error';
import { toMs } from '../queue/duration';
import { runScript } from '../scripts/run-script';
import { checkStream } from './define-stream';
import { APPEND } from './scripts';
import type {
	BoundStream,
	FollowOptions,
	ReadOptions,
	StreamDefinition,
	StreamEntry,
} from './types';

/** The one field an entry is stored under: the schema's value as JSON. */
const FIELD = 'd';

/** Milliseconds a `follow` waits per round trip before it checks its signal. */
const FOLLOW_BLOCK_MS = 5000;
const FOLLOW_COUNT = 100;

function positive(value: number | undefined, what: string): void {
	if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
		throw new TypeError(
			`${what} is ${value}; it is a whole number, at least 1`,
		);
	}
}

/** Entries as Redis sends them: `[id, [field, value, ...]]`. */
function parseEntries<S extends z.ZodType>(
	definition: StreamDefinition<S, never>,
	key: string,
	reply: unknown,
): StreamEntry<z.output<S>>[] {
	if (!Array.isArray(reply)) return [];
	return reply.map((row: [string, string[]]) => {
		const [id, fields] = row;
		const at = fields.indexOf(FIELD);
		let value: unknown;
		let failure: unknown;
		try {
			if (at < 0 || fields.length !== 2) throw new Error('unexpected fields');
			value = JSON.parse(fields[at + 1] as string);
		} catch (error) {
			failure = error;
		}
		const result =
			failure === undefined ? definition.schema.safeParse(value) : undefined;
		if (result === undefined || !result.success) {
			throw new RedisError(
				'INVALID',
				key,
				`Entry ${id} of the stream "${definition.name}" does not match its schema${
					result === undefined
						? ''
						: `: ${result.error.issues.map((issue) => issue.message).join('; ')}`
				}`,
				{ cause: result === undefined ? failure : result.error },
			);
		}
		return { id, data: result.data };
	});
}

/** The entries of an XREAD reply: a map in RESP3, a list of pairs in RESP2. */
function readReply(reply: unknown, key: string): unknown {
	if (reply === null || reply === undefined) return [];
	if (Array.isArray(reply)) {
		const pair = reply.find((p: [string, unknown]) => p[0] === key);
		return pair?.[1] ?? [];
	}
	return (reply as Record<string, unknown>)[key] ?? [];
}

/**
 * Binds a stream to a client.
 *
 * ```ts
 * const log = bindStream(client, roomLog);
 * const id = await log.append({ room: 'a' }, { user: 'u1', text: 'hi' });
 * await log.range({ room: 'a' }, { count: 50, reverse: true });
 * for await (const entry of log.follow({ room: 'a' }, { after: '0' })) {
 * 	console.log(entry.id, entry.data.text);
 * }
 * ```
 *
 * No instance prefix is added: put it in `name`, as for a quota.
 */
export function bindStream<S extends z.ZodType, P>(
	client: RedisClient,
	definition: StreamDefinition<S, P>,
): BoundStream<S, P> {
	checkStream(definition, 'bindStream');
	const { name } = definition;
	const ttlMs =
		definition.ttl === undefined
			? 0
			: toMs(definition.ttl, `bindStream: "${name}" ttl`);
	const keyFor = (params: P) => `${name}:${definition.key(params)}`;
	const parse = (key: string, reply: unknown) =>
		parseEntries(definition as StreamDefinition<S, never>, key, reply);
	const capArgs = (maxLen: number) => [
		'MAXLEN',
		...(definition.approximate === true ? ['~'] : []),
		String(maxLen),
	];

	async function readOn(
		connection: RedisClient,
		key: string,
		after: string,
		count: number | undefined,
		blockMs: number | undefined,
	): Promise<StreamEntry<z.output<S>>[]> {
		const args: string[] = [];
		if (count !== undefined) args.push('COUNT', String(count));
		if (blockMs !== undefined) args.push('BLOCK', String(blockMs));
		args.push('STREAMS', key, after);
		return parse(key, readReply(await connection.send('XREAD', args), key));
	}

	return {
		definition,
		keyFor,
		async append(params, entry) {
			const result = definition.schema.safeParse(entry);
			if (!result.success) {
				throw new RedisError(
					'INVALID',
					keyFor(params),
					`This entry does not match the schema the stream "${name}" carries: ${result.error.issues
						.map((issue) => issue.message)
						.join('; ')}`,
					{ cause: result.error },
				);
			}
			const reply = await runScript(
				client,
				APPEND,
				[keyFor(params)],
				[
					ttlMs,
					...(definition.maxLen === undefined
						? []
						: capArgs(definition.maxLen)),
					'*',
					FIELD,
					JSON.stringify(result.data),
				],
			);
			return String(reply);
		},
		async range(params, options = {}) {
			positive(options.count, `range on "${name}": count`);
			const key = keyFor(params);
			const from = options.from ?? '-';
			const to = options.to ?? '+';
			const args = options.reverse === true ? [key, to, from] : [key, from, to];
			if (options.count !== undefined)
				args.push('COUNT', String(options.count));
			return parse(
				key,
				await client.send(
					options.reverse === true ? 'XREVRANGE' : 'XRANGE',
					args,
				),
			);
		},
		async read(params, options: ReadOptions) {
			positive(options.count, `read on "${name}": count`);
			if (typeof options.after !== 'string' || options.after.length === 0) {
				throw new TypeError(
					`read on "${name}": after is an entry id, '0' or '$'`,
				);
			}
			const key = keyFor(params);
			if (options.block === undefined) {
				return await readOn(
					client,
					key,
					options.after,
					options.count,
					undefined,
				);
			}
			const blockMs = toMs(options.block, `read on "${name}": block`);
			if (blockMs < 1) {
				throw new TypeError(
					`read on "${name}": block is 0; it must be at least 1 millisecond (omit it to return at once)`,
				);
			}
			// A blocked connection serves nothing else: wait on a copy.
			const connection = await client.duplicate();
			try {
				await connection.connect();
				return await readOn(
					connection,
					key,
					options.after,
					options.count,
					blockMs,
				);
			} finally {
				connection.close();
			}
		},
		async *follow(params, options: FollowOptions) {
			const count = options.count ?? FOLLOW_COUNT;
			positive(count, `follow on "${name}": count`);
			if (typeof options.after !== 'string' || options.after.length === 0) {
				throw new TypeError(
					`follow on "${name}": after is an entry id, '0' or '$'`,
				);
			}
			const { signal } = options;
			const aborted = () => signal?.aborted === true;
			if (aborted()) return;
			const key = keyFor(params);
			const connection = await client.duplicate();
			const stop = () => connection.close();
			signal?.addEventListener('abort', stop, { once: true });
			try {
				await connection.connect();
				// `$` is resolved once: reading `$` again would skip what arrived
				// between two round trips.
				let after = options.after;
				if (after === '$') {
					const last = await client.send('XREVRANGE', [
						key,
						'+',
						'-',
						'COUNT',
						'1',
					]);
					after =
						Array.isArray(last) && last.length > 0 ? String(last[0][0]) : '0';
				}
				while (!aborted()) {
					let batch: StreamEntry<z.output<S>>[];
					try {
						batch = await readOn(
							connection,
							key,
							after,
							count,
							FOLLOW_BLOCK_MS,
						);
					} catch (error) {
						if (aborted()) return;
						throw error;
					}
					for (const entry of batch) {
						after = entry.id;
						yield entry;
					}
				}
			} finally {
				signal?.removeEventListener('abort', stop);
				connection.close();
			}
		},
		async trim(params, options = {}) {
			const key = keyFor(params);
			if (options.minId !== undefined) {
				return Number(
					await client.send('XTRIM', [
						key,
						'MINID',
						...(definition.approximate === true ? ['~'] : []),
						options.minId,
					]),
				);
			}
			const maxLen = options.maxLen ?? definition.maxLen;
			if (maxLen === undefined) {
				throw new TypeError(
					`trim on "${name}": give maxLen or minId, the definition has no maxLen`,
				);
			}
			positive(maxLen, `trim on "${name}": maxLen`);
			return Number(await client.send('XTRIM', [key, ...capArgs(maxLen)]));
		},
		async expire(params, ttl) {
			const ms = toMs(ttl, `expire on "${name}": ttl`);
			if (ms < 1) {
				throw new TypeError(
					`expire on "${name}": ttl is 0; it must be at least 1 millisecond`,
				);
			}
			return (
				Number(await client.send('PEXPIRE', [keyFor(params), String(ms)])) === 1
			);
		},
		async length(params) {
			return Number(await client.send('XLEN', [keyFor(params)]));
		},
		async delete(params) {
			return Number(await client.send('DEL', [keyFor(params)])) > 0;
		},
	};
}
