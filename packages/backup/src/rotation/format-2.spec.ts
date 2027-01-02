import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { rm, writeFile } from 'node:fs/promises';
import { memorySource } from '../../test/fixtures';
import { format2Repository } from '../../test/format-2';
import { rejection } from '../../test/rejection';
import { generateSigningKeys } from '../crypto/signing';
import type { BackupError } from '../errors/backup-error';
import type { Repository } from '../repository/types';

const t = format2Repository();
afterEach(() => setSystemTime());

const day = (n: number) => new Date(Date.UTC(2027, 0, 1 + n, 12));

/** Three backups: the last one reads from the two before it. */
async function chain(options = {}): Promise<[string, string, string]> {
	const a = await t.backup({ a: 'one' }, options);
	const b = await t.backup({ a: 'one', b: 'two' }, options);
	const c = await t.backup({ a: 'one', b: 'two', c: 'three' }, options);
	return [a, b, c];
}

const later = () => new Date(Date.now() + 365 * 86_400_000);

describe('prune, format 2', () => {
	test('60 daily incrementals go down to what the kept ones need', async () => {
		const made = new Map<string, Record<string, string>>();
		for (let n = 0; n < 60; n++) {
			setSystemTime(day(n));
			const files = {
				'a-stable': 'never changes',
				'b-daily': `day ${n}`,
				'c-weekly': `week ${Math.floor(n / 7)}`,
			};
			made.set(await t.backup(files), files);
		}
		const pruned = await t.bound().prune({ keep: { last: 7 } });
		const ids = [...made.keys()];
		const kept = pruned.kept.map((d) => d.id).sort();
		// The last 7, the first (the stable file) and day 49, which holds the
		// weekly file of the older days among those 7.
		expect(kept).toEqual(
			[ids[0] as string, ids[49] as string, ...ids.slice(-7)].sort(),
		);
		expect(pruned.kept.find((d) => d.id === ids[0])?.reasons).toContain(
			`holder of ${ids[59]}`,
		);
		expect(await t.ids()).toEqual(kept);
		for (const id of ids.slice(-7)) {
			expect(await t.restored(id)).toEqual(
				made.get(id) as Record<string, string>,
			);
		}
	}, 60_000);

	test('a holder’s own holders go: it says so and is never built on', async () => {
		const a = await t.backup({ a: 'one' });
		const b = await t.backup({ a: 'one', b: 'two' });
		const c = await t.backup({ a: 'changed', b: 'two' });
		const pruned = await t.bound().prune({ keep: { last: 1 } });
		expect(pruned.removed.map((d) => d.id)).toEqual([a]);
		expect(pruned.kept.map((d) => d.id)).toEqual([c, b]);
		expect(await t.restored(c)).toEqual({ a: 'changed', b: 'two' });
		const listing = await t.bound().list();
		expect(listing.backups.find((x) => x.id === b)?.missingHolders).toEqual([
			a,
		]);
		expect(listing.backups.find((x) => x.id === c)?.missingHolders).toEqual([]);
		const error = (await rejection(t.bound().verify(b))) as BackupError;
		expect(error.code).toBe('INTEGRITY');
	});

	test('a holder lost by accident makes it remove nothing more', async () => {
		const [a, b, c] = await chain();
		await rm(t.path(a, 'manifest.json'));
		const pruned = await t
			.bound()
			.prune({ keep: { last: 1 }, now: later(), incompleteAfter: 600_000 });
		expect(pruned.incomplete).toEqual([]);
		expect(await t.ids()).toEqual([a, b, c]);
	});

	test('a broken newest backup takes no good one’s place', async () => {
		const full = await t.backup({ a: 'one' });
		const other = await t.bound().create(memorySource({ z: 'alone' }));
		const last = await t.backup({ z: 'alone', zz: 'more' });
		await rm(t.path(other.id, 'manifest.json'));
		const pruned = await t.bound().prune({ keep: { last: 1 } });
		expect(pruned.kept.map((d) => d.id)).toContain(full);
		expect(pruned.kept.map((d) => d.id)).toContain(last);
		expect(await t.ids()).toContain(other.id);
	});

	test('a holder that cannot be read: prune refuses, nothing goes', async () => {
		const [a, b, c] = await chain();
		const inner = t.local();
		const failing: Repository = {
			...inner,
			async get(key) {
				if (key === `app/${a}/manifest.json`) throw new Error('timeout');
				return inner.get(key);
			},
		};
		await rejection(t.bound({}, failing).prune({ keep: { last: 1 } }));
		expect(await t.ids()).toEqual([a, b, c]);
	});

	test('an unsigned newest manifest keeps every older one', async () => {
		const signing = { key: generateSigningKeys().privateKey };
		const a = await t.backup({ a: 'one' }, { signing });
		const b = await t.backup({ a: 'two' }, { signing });
		const c = await t.backup({ a: 'three' }, { signing });
		await rm(t.path(c, 'manifest.sig'));
		const pruned = await t.bound({ signing }).prune({ keep: { last: 1 } });
		expect(pruned.unreadable).toEqual([c]);
		expect(pruned.removed).toEqual([]);
		expect(await t.ids()).toEqual([a, b, c]);
	});

	test('a forged manifest naming no holder removes nothing it hides', async () => {
		const signing = { key: generateSigningKeys().privateKey };
		const [a, b, c] = await chain({ signing });
		await t.rewrite(c, (m) => ({ ...m, holders: [] }));
		const pruned = await t.bound({ signing }).prune({ keep: { last: 1 } });
		expect(pruned.removed).toEqual([]);
		expect(await t.ids()).toEqual([a, b, c]);
	});

	test('an unreadable manifest keeps the holders its bytes name', async () => {
		const a = await t.backup({ a: 'one' });
		const b = await t.backup({ a: 'two' });
		const c = await t.backup({ a: 'two', b: 'x' });
		const d = await t.bound().create(memorySource({ z: 'alone' }));
		await t.rewrite(c, (m) => ({ ...m, unknown: true }));
		const pruned = await t.bound().prune({ keep: { last: 1 } });
		expect(pruned.unreadable).toEqual([c]);
		expect(pruned.removed.map((x) => x.id)).toEqual([a]);
		expect(await t.ids()).toEqual([b, c, d.id]);
	});

	test('bytes that say nothing keep every older format 2 backup', async () => {
		const [a, b, c] = await chain();
		const d = await t.bound().create(memorySource({ z: 'alone' }));
		await writeFile(t.path(c, 'manifest.json'), 'not a manifest');
		const pruned = await t.bound().prune({ keep: { last: 1 } });
		expect(pruned.removed).toEqual([]);
		expect(await t.ids()).toEqual([a, b, c, d.id]);
		expect(pruned.kept.find((x) => x.id === a)?.reasons[0]).toContain(
			'does not say what it needs',
		);
	});

	test('a create under way holds prune off', async () => {
		const a = await t.backup({ a: 'one' });
		const started = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const source = memorySource({ a: 'two' });
		const running = t.bound().create({
			...source,
			async *entries() {
				started.resolve();
				await release.promise;
				yield* source.entries();
			},
		});
		await started.promise;
		const error = (await rejection(
			t.bound().prune({ keep: { last: 1 } }),
		)) as BackupError;
		expect(error.code).toBe('LOCKED');
		release.resolve();
		const { id } = await running;
		expect(await t.ids()).toEqual([a, id].sort());
	});

	test('maxTotalSize drops only what frees something', async () => {
		setSystemTime(day(0));
		const alone = await t.bound().create(memorySource({ z: 'alone' }));
		setSystemTime(day(1));
		const a = await t.bound().create(memorySource({ a: 'one' }));
		setSystemTime(day(2));
		const b = await t.backup({ a: 'one', b: 'two' });
		setSystemTime(day(3));
		const c = await t.backup({ a: 'one', b: 'two', c: 'three' });
		const pruned = await t
			.bound()
			.prune({ keep: { daily: 30, maxTotalSize: 1 } });
		expect(pruned.overSize).toBe(true);
		expect(pruned.removed.map((x) => x.id)).toEqual([alone.id]);
		expect(await t.ids()).toEqual([a.id, b, c]);
	});
});
