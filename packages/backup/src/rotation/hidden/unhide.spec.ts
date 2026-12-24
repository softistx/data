import { describe, expect, test } from 'bun:test';
import { createPrivateKey, sign } from 'node:crypto';
import { bytes, memorySource } from '../../../test/fixtures';
import { rejection } from '../../../test/rejection';
import { noDelete, versionedS3 } from '../../../test/versioned-s3';
import type { BackupError } from '../../errors/backup-error';
import type { Repository } from '../../repository/types';

const s3 = versionedS3();
const { appendOnly } = s3;

const manifestOf = (id: string): string => `nightly/app/${id}/manifest.json`;
const objectOf = (id: string): string => `nightly/app/${id}/0.age`;

async function written(signed = false) {
	const bound = await s3.bind(noDelete(appendOnly()), { signed });
	const { id } = await bound.backups.create(
		memorySource({ 'a.txt': 'alpha', 'b.bin': bytes(1000) }),
	);
	return { ...bound, id };
}

/** A manifest that reads and matches the objects, and is not the writer's. */
async function forge(id: string): Promise<string> {
	const manifest = await s3.client().file(manifestOf(id)).json();
	return JSON.stringify({
		...manifest,
		createdAt: '2000-01-01T00:00:00.000Z',
	});
}

/** A store someone else writes `key` to, just before the writer does. */
function preempted(repository: Repository, junk: string): Repository {
	return {
		...repository,
		async put(key, file) {
			if (key.endsWith('/manifest.json')) {
				await s3.client().write(`nightly/${key}`, junk);
			}
			await repository.put(key, file);
		},
	};
}

for (const signed of [false, true]) {
	describe(`unhide, ${signed ? 'signed' : 'unsigned'}`, () => {
		test('repairs what was written over, then stops reporting it', async () => {
			const { backups, identities, id } = await written(signed);
			expect((await backups.listHidden()).altered).toEqual([]);
			await s3.client().write(objectOf(id), 'not what was there');
			const listing = await backups.listHidden();
			expect(listing.backups).toEqual([]);
			expect(listing.altered.map((b) => b.id)).toEqual([id]);

			expect((await backups.unhide(id)).restored).toEqual([id]);
			await backups.verify(id, { identities });
			expect((await backups.listHidden()).altered).toEqual([]);
			expect((await backups.unhide(id)).restored).toEqual([]);
		});

		test('still reads once the lifecycle erased the first versions', async () => {
			const { backups, identities, id } = await written(signed);
			await s3.client().write(manifestOf(id), 'junk');
			await s3.client().write(objectOf(id), 'junk');
			await backups.unhide(id);
			await s3.erase(manifestOf(id));
			await s3.erase(objectOf(id));
			// What was written over them is now the oldest.
			expect((await backups.unhide(id)).restored).toEqual([]);
			expect((await backups.listHidden()).altered).toEqual([]);
			await backups.verify(id, { identities });
		});

		test('passes over a manifest written before the writer’s own', async () => {
			const bound = await s3.bind(preempted(noDelete(appendOnly()), 'junk'), {
				signed,
			});
			const { id } = await bound.backups.create(memorySource({ a: 'one' }));
			expect((await bound.backups.listHidden()).altered).toEqual([]);
			await s3.hide(id);
			expect((await bound.backups.unhide(id)).restored).toEqual([id]);
			await bound.backups.verify(id, { identities: bound.identities });
		});

		test('brings back what was written over and then hidden', async () => {
			const { backups, identities, id } = await written(signed);
			await s3.client().write(objectOf(id), 'junk');
			await s3.client().write(manifestOf(id), 'junk');
			await s3.hide(id);
			const listing = await backups.listHidden();
			expect(listing.backups.map((b) => b.id)).toEqual([id]);
			expect(listing.altered).toEqual([]);
			await backups.unhide(id);
			await backups.verify(id, { identities });
		});

		test('brings a chain back, the oldest first', async () => {
			const { backups, identities, id } = await written(signed);
			const next = await backups.create(memorySource({ 'a.txt': 'beta' }), {
				kind: 'incremental',
				identities,
			});
			await s3.hide(id);
			await s3.hide(next.id);
			expect((await backups.unhide(next.id)).restored).toEqual([id, next.id]);
			await backups.verify(next.id, { identities });
		});

		test('writes nothing of a backup partly erased', async () => {
			const { backups, id } = await written(signed);
			await s3.hide(id);
			await s3.erase(objectOf(id));
			expect((await backups.listHidden()).unreadable).toEqual([id]);
			expect(await rejection(backups.unhide(id))).toMatchObject({
				code: 'INTEGRITY',
			});
			expect(await s3.current(`nightly/app/${id}/`)).toEqual([]);
		});
	});
}

describe('two manifests that differ', () => {
	test('unsigned: refused until one is chosen', async () => {
		const { backups, identities, id } = await written();
		const own = await s3.client().file(manifestOf(id)).text();
		await s3.client().write(manifestOf(id), await forge(id));
		expect((await backups.listHidden()).altered.map((b) => b.id)).toEqual([id]);

		const error = (await rejection(backups.unhide(id))) as BackupError;
		expect(error).toMatchObject({ code: 'AMBIGUOUS', id });
		expect(error.versions).toHaveLength(2);
		const [first, second] = error.versions;
		expect(error.message).toContain(first?.versionId as string);
		expect(error.message).toContain(second?.at.toISOString() as string);
		expect(
			await rejection(backups.unhide(id, { manifests: { [id]: 'no-such' } })),
		).toMatchObject({ code: 'NOT_FOUND' });

		const chosen = { [id]: first?.versionId as string };
		expect((await backups.unhide(id, { manifests: chosen })).restored).toEqual([
			id,
		]);
		expect(await s3.client().file(manifestOf(id)).text()).toBe(own);
		// The other one is still kept, so the id stays reported.
		expect((await backups.listHidden()).altered.map((b) => b.id)).toEqual([id]);
		await backups.verify(id, { identities });
		await backups.prune({ keep: { last: 1 } });
	});

	test('two that a trusted key signed: refused until one is chosen', async () => {
		const { backups, keys, identities, id } = await written(true);
		const own = await s3.client().file(manifestOf(id)).text();
		// The signing key was on the host: the thief signs as well as it did.
		const forged = await forge(id);
		const signature = sign(
			null,
			Buffer.from(forged),
			createPrivateKey(keys.signing?.privateKey as string),
		);
		await s3.client().write(manifestOf(id), forged);
		await s3.client().write(`nightly/app/${id}/manifest.sig`, signature);
		expect((await backups.listHidden()).altered.map((b) => b.id)).toEqual([id]);
		await s3.hide(id);
		expect((await backups.listHidden()).altered.map((b) => b.id)).toEqual([id]);

		const error = (await rejection(backups.unhide(id))) as BackupError;
		expect(error).toMatchObject({ code: 'AMBIGUOUS', id });
		expect(error.versions).toHaveLength(2);
		const chosen = { [id]: error.versions[0]?.versionId as string };
		await backups.unhide(id, { manifests: chosen });
		expect(await s3.client().file(manifestOf(id)).text()).toBe(own);
		await backups.verify(id, { identities });
	});

	for (const signed of [false, true]) {
		const how = signed ? 'signed' : 'unsigned';
		test(`${how}: a genuine one missing an object still counts`, async () => {
			const { backups, keys, id } = await written(signed);
			// The other manifest names fewer objects, all of them there.
			const manifest = await s3.client().file(manifestOf(id)).json();
			const forged = JSON.stringify({
				...manifest,
				objects: manifest.objects.slice(0, 1),
			});
			await s3.client().write(manifestOf(id), forged);
			if (keys.signing) {
				const signature = sign(
					null,
					Buffer.from(forged),
					createPrivateKey(keys.signing.privateKey),
				);
				await s3.client().write(`nightly/app/${id}/manifest.sig`, signature);
			}
			await s3.erase(`nightly/app/${id}/1.age`);

			expect((await backups.listHidden()).altered.map((b) => b.id)).toEqual([
				id,
			]);
			const error = (await rejection(backups.unhide(id))) as BackupError;
			expect(error).toMatchObject({ code: 'AMBIGUOUS' });
			expect(error.versions).toHaveLength(2);
			expect(error.message).toContain('(not all its objects are there)');
		});
	}

	for (const gone of ['manifest.json', '0.age']) {
		test(`a listed version of ${gone} that does not read throws`, async () => {
			const bound = await written();
			await s3.client().write(manifestOf(bound.id), await forge(bound.id));
			await s3.client().write(objectOf(bound.id), 'junk');
			const inner = appendOnly();
			const listed: string[] = [];
			// The oldest version of one key answers as a 404 does.
			const patchy: Repository = {
				...inner,
				history: {
					async *list(prefix) {
						for await (const version of inner.history?.list(prefix) ?? []) {
							if (version.key.endsWith(gone)) listed.push(version.versionId);
							yield version;
						}
					},
					async get(key, versionId) {
						if (key.endsWith(gone) && versionId === listed.at(-1)) {
							return undefined;
						}
						return inner.history?.get(key, versionId);
					},
				},
			};
			const { backups } = await s3.bind(patchy, { with: bound.keys });
			for (const call of [backups.listHidden(), backups.unhide(bound.id)]) {
				expect(await rejection(call)).toMatchObject({
					code: 'INTEGRITY',
					message: expect.stringContaining('could not be read'),
				});
			}
		});
	}

	test('signed: the one a trusted key signed, without asking', async () => {
		const { backups, identities, id } = await written(true);
		const own = await s3.client().file(manifestOf(id)).text();
		await s3.client().write(manifestOf(id), await forge(id));
		expect((await backups.unhide(id)).restored).toEqual([id]);
		expect(await s3.client().file(manifestOf(id)).text()).toBe(own);
		await backups.verify(id, { identities });
	});

	test('no trusted key and two signatures: restored without one', async () => {
		const { backups, keys, identities, id } = await written(true);
		const signature = `nightly/app/${id}/manifest.sig`;
		await s3.client().write(signature, 'not a signature');
		await s3.client().write(signature, 'nor this one');
		await s3.hide(id);
		const keyless = await s3.bind(appendOnly(), {
			with: { age: keys.age, signing: undefined },
		});
		const unhidden = await keyless.backups.unhide(id);
		expect(unhidden.restored).toEqual([id]);
		expect(unhidden.signaturesLeft).toEqual([id]);
		expect(await s3.current(`nightly/app/${id}/`)).not.toContain(
			`app/${id}/manifest.sig`,
		);
		expect((await keyless.backups.listHidden()).altered).toEqual([]);
		await keyless.backups.verify(id, { identities });
		// Whoever trusts the key finds the genuine one.
		expect((await backups.unhide(id)).signaturesLeft).toEqual([]);
		await backups.verify(id, { identities });
	});
});

describe('a lock in the way of unhide', () => {
	const garbage = 'nightly/app/locks/20000101T000000000Z-00000000.json';

	test('holds it off until overrideLocks says otherwise', async () => {
		const { backups, id } = await written();
		await s3.hide(id);
		await s3.client().write(garbage, 'junk');
		expect(await rejection(backups.unhide(id))).toMatchObject({
			code: 'LOCKED',
		});
		const unhidden = await backups.unhide(id, { overrideLocks: true });
		expect(unhidden.restored).toEqual([id]);
		expect(unhidden.overriddenLocks).toEqual([
			'app/locks/20000101T000000000Z-00000000.json',
		]);
		expect(await s3.client().file(garbage).text()).toBe('junk');
	});

	test('the locks gone past are on the error of a call that fails', async () => {
		const { backups, id } = await written();
		await s3.hide(id);
		await s3.erase(objectOf(id));
		await s3.client().write(garbage, 'junk');
		expect(
			await rejection(backups.unhide(id, { overrideLocks: true })),
		).toMatchObject({
			code: 'INTEGRITY',
			overriddenLocks: ['app/locks/20000101T000000000Z-00000000.json'],
		});
	});

	test('a lease that ran out writes nothing more', async () => {
		const bound = await written();
		await s3.hide(bound.id);
		const inner = appendOnly();
		let locks = 0;
		const slow: Repository = {
			...inner,
			// The lock is written once; no renewal of it gets through.
			async put(key, file) {
				if (key.includes('/locks/') && locks++ > 0) throw new Error('away');
				await inner.put(key, file);
			},
			history: {
				list: (prefix) => inner.history?.list(prefix) as never,
				async get(key, versionId) {
					await Bun.sleep(400);
					return inner.history?.get(key, versionId);
				},
			},
		};
		const { backups } = await s3.bind(slow, { with: bound.keys, lease: 1000 });
		expect(await rejection(backups.unhide(bound.id))).toMatchObject({
			code: 'LEASE_LOST',
		});
		expect(await s3.current(`nightly/app/${bound.id}/`)).toEqual([]);
	}, 30_000);
});
