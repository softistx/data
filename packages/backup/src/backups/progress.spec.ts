import { describe, expect, test } from 'bun:test';
import { aborting, expectAborted, setup } from '../../test/aborting';
import { bytes, memorySource, streamOf } from '../../test/fixtures';
import type { CreateProgress } from './progress';

const state = setup();

describe('create with onProgress', () => {
	test('counts what is read and what the repository takes', async () => {
		const seen: CreateProgress[] = [];
		const created = await state.bound().create(state.source(), {
			onProgress: (progress) => seen.push({ ...progress }),
		});
		expect(seen.at(-1)?.read).toBe(created.size);
		// The manifest is counted too, and `storedSize` leaves it out.
		expect(seen.at(-1)?.uploaded).toBeGreaterThan(created.storedSize);
		expect(seen.length).toBeGreaterThan(2);
	});

	test('a repository that reports on the way is counted once', async () => {
		const seen: number[] = [];
		const totals = { given: 0 };
		const repository = state.over({
			put: async (key, file, options) => {
				const size = Bun.file(file).size;
				options?.onProgress?.(1);
				options?.onProgress?.(size + 100);
				options?.onProgress?.(1);
				await state.store.put(key, file);
				if (options?.onProgress) totals.given += size;
			},
		});
		await state.bound(repository).create(state.source(), {
			onProgress: ({ uploaded }) => seen.push(uploaded),
		});
		expect(seen.at(-1)).toBe(totals.given);
	});

	test('read advances while a slow source is read', async () => {
		const first = Promise.withResolvers<void>();
		const source = memorySource({});
		source.entries = async function* () {
			yield {
				name: 'slow',
				open: () =>
					new ReadableStream<Uint8Array>({
						async start(controller) {
							controller.enqueue(bytes(1000));
							// Goes on only once the first bytes were told.
							await first.promise;
							controller.enqueue(bytes(500));
							controller.close();
						},
					}),
			};
		};
		const seen: number[] = [];
		await state.bound().create(source, {
			onProgress: ({ read }) => {
				seen.push(read);
				first.resolve();
			},
		});
		expect(seen[0]).toBe(1000);
		expect(seen.at(-1)).toBe(1500);
	});

	test('says nothing once the call is aborted', async () => {
		const { signal, reason, hang } = aborting();
		let late: (() => void) | undefined;
		const seen: CreateProgress[] = [];
		const repository = state.over({
			put: (key, file, options) => {
				if (key.includes('/locks/')) return state.store.put(key, file);
				late = () => options?.onProgress?.(10);
				return hang();
			},
		});
		await expectAborted(
			state.bound(repository).create(state.source(), {
				signal,
				onProgress: (progress) => seen.push({ ...progress }),
			}),
			reason,
		);
		const before = seen.length;
		late?.();
		expect(seen).toHaveLength(before);
	});

	test('a callback that throws does not fail the backup', async () => {
		const source = memorySource({});
		source.entries = async function* () {
			yield { name: 'a', open: () => streamOf('text') };
		};
		const warned = new Promise<Error & { code?: string }>((resolve) =>
			process.once('warning', resolve),
		);
		const created = await state.bound().create(source, {
			onProgress: () => {
				throw new Error('a bug in the caller');
			},
		});
		expect(await state.listed()).toEqual([created.id]);
		expect((await warned).code).toBe('NxgtBackupProgress');
	});

	test('a repository is passed nothing new without it', async () => {
		const options: unknown[] = [];
		const repository = state.over({
			put: (key, file, given) => {
				if (!key.includes('/locks/')) options.push(given);
				return state.store.put(key, file);
			},
		});
		await state.bound(repository).create(state.source());
		expect(options.length).toBeGreaterThan(0);
		expect(options.every((given) => given === undefined)).toBe(true);
	});
});
