import type { BackupContext } from '../backups/context';
import { BackupError } from '../errors/backup-error';
import type { Repository } from '../repository/types';

/** The longest a clean-up waits for an answer once the call was aborted. */
const GRACE = 5000;

/**
 * One call's `AbortSignal`, as every wait of it reads it. A signal checked
 * only between two steps does nothing while a driver or a store never
 * answers, so each wait is raced against it instead. Without a signal,
 * every method hands back what it was given: nothing changes.
 */
export interface Gate {
	readonly signal: AbortSignal | undefined;
	/** What a source, a target or a repository is passed. */
	readonly options: { signal: AbortSignal } | undefined;
	/** The backup's id, once there is one, for the error. */
	id: string | undefined;
	/**
	 * Set once the call did what an abort can no longer undo: it then ends
	 * with its own result or error, never `ABORTED`.
	 */
	committed: boolean;
	error(): BackupError;
	/** Throws `ABORTED` when the signal is. */
	check(): void;
	/**
	 * `work`, or `ABORTED` as soon as the signal is: its answer is then not
	 * waited for. `late` is given what it answers with all the same.
	 */
	race<T>(
		work: () => T | PromiseLike<T>,
		late?: (value: T) => unknown,
	): Promise<T>;
	/**
	 * `work`, waited for as long as it takes until the signal aborts, then
	 * for `grace` more: for what is worth finishing — a clean-up, or the
	 * write that makes a backup exist.
	 */
	bounded<T>(work: Promise<T>): Promise<T>;
	/** `stream`, failing with `ABORTED` and cancelled when the signal aborts. */
	stream(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array>;
	/** `iterable`, each of its steps raced. */
	iterate<T>(iterable: AsyncIterable<T>): AsyncIterable<T>;
	/**
	 * `repository`, each of its calls raced but `delete`, which is waited for
	 * under the lock: see `Lease.awaiting`. Never for a lock: see `renewing`.
	 */
	repository(repository: Repository): Repository;
	/** `ctx` over such repositories. */
	scope(ctx: BackupContext): BackupContext;
}

const ignore = (): undefined => undefined;

export function gateOf(
	ctx: BackupContext,
	call: string,
	signal: AbortSignal | undefined,
	id?: string,
): Gate {
	const grace = Math.min(GRACE, ctx.lease);
	const gate: Gate = {
		signal,
		options: signal ? { signal } : undefined,
		id,
		committed: false,
		error: () =>
			new BackupError(`${call} on "${ctx.backup}": the call was aborted`, {
				code: 'ABORTED',
				backup: ctx.backup,
				id: gate.id,
				cause: signal?.reason,
			}),
		check() {
			if (signal?.aborted) throw gate.error();
		},
		async race<T>(
			work: () => T | PromiseLike<T>,
			late?: (value: T) => unknown,
		): Promise<T> {
			if (!signal) return work();
			gate.check();
			const answer = Promise.withResolvers<T>();
			let abandoned = false;
			const onAbort = () => {
				abandoned = true;
				answer.reject(gate.error());
			};
			signal.addEventListener('abort', onAbort, { once: true });
			new Promise<T>((resolve) => resolve(work()))
				.then(
					(value) => {
						if (abandoned) return late?.(value);
						answer.resolve(value);
						return undefined;
					},
					(error) => answer.reject(error),
				)
				.catch(ignore)
				.finally(() => signal.removeEventListener('abort', onAbort));
			return answer.promise;
		},
		bounded<T>(work: Promise<T>): Promise<T> {
			if (!signal) return work;
			const answer = Promise.withResolvers<T>();
			let timer: ReturnType<typeof setTimeout> | undefined;
			const onAbort = () => {
				timer = setTimeout(() => answer.reject(gate.error()), grace);
			};
			if (signal.aborted) onAbort();
			else signal.addEventListener('abort', onAbort, { once: true });
			work.then(answer.resolve, answer.reject);
			return answer.promise.finally(() => {
				clearTimeout(timer);
				signal.removeEventListener('abort', onAbort);
			});
		},
		stream: (stream) =>
			signal ? abortableStream(gate, signal, stream) : stream,
		iterate: <T>(iterable: AsyncIterable<T>) =>
			signal ? abortableIterable(gate, iterable) : iterable,
		repository: (repository) =>
			signal ? abortableRepository(gate, repository) : repository,
		scope: (context) =>
			signal
				? {
						...context,
						repositories: context.repositories.map(gate.repository),
					}
				: context,
	};
	return gate;
}

/**
 * Runs one call under its gate: nothing starts when the signal is already
 * aborted, and whatever fails once it is comes out as `ABORTED` — an error a
 * step swallowed or turned into another included — unless the call had
 * committed.
 */
export async function underGate<T>(
	gate: Gate,
	work: () => Promise<T>,
): Promise<T> {
	gate.check();
	try {
		return await work();
	} catch (error) {
		if (!gate.committed) gate.check();
		throw error;
	}
}

function abortableStream(
	gate: Gate,
	signal: AbortSignal,
	stream: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
	const reader = stream.getReader();
	let onAbort = (): void => {};
	const done = () => signal.removeEventListener('abort', onAbort);
	return new ReadableStream<Uint8Array>({
		start(controller) {
			onAbort = () => {
				controller.error(gate.error());
				reader.cancel(signal.reason).catch(ignore);
			};
			if (signal.aborted) onAbort();
			else signal.addEventListener('abort', onAbort, { once: true });
		},
		async pull(controller) {
			try {
				const read = await reader.read();
				// The stream already failed: cancelling ends a pending read.
				if (signal.aborted) return;
				if (read.done) {
					done();
					controller.close();
				} else controller.enqueue(read.value);
			} catch (error) {
				if (signal.aborted) return;
				done();
				controller.error(error);
			}
		},
		cancel(reason) {
			done();
			return reader.cancel(reason);
		},
	});
}

async function* abortableIterable<T>(
	gate: Gate,
	iterable: AsyncIterable<T>,
): AsyncGenerator<T> {
	const iterator = iterable[Symbol.asyncIterator]();
	let ended = false;
	try {
		for (;;) {
			const next = await gate.race(() => iterator.next());
			if (next.done) {
				ended = true;
				return;
			}
			yield next.value;
		}
	} finally {
		if (!ended) {
			// A generator closes only after the step it is in: one that never
			// answers is given the grace, no more.
			const closing = Promise.resolve(iterator.return?.()).catch(ignore);
			await gate.bounded(closing).catch(ignore);
		}
	}
}

function abortableRepository(gate: Gate, repository: Repository): Repository {
	return {
		name: repository.name,
		appendOnly: repository.appendOnly,
		history: repository.history,
		put: (key, file) =>
			gate.race(() => repository.put(key, file, gate.options)),
		get: async (key) => {
			const stream = await gate.race(
				() => repository.get(key),
				(late) => late?.cancel(),
			);
			return stream && gate.stream(stream);
		},
		list: (prefix) => gate.iterate(repository.list(prefix)),
		...(repository.listSized
			? {
					listSized: (prefix: string) =>
						gate.iterate(
							(
								repository.listSized as NonNullable<Repository['listSized']>
							).call(repository, prefix),
						),
				}
			: {}),
		delete: (key) => repository.delete(key),
	};
}
