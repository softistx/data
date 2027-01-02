import { describe, expect, test } from 'bun:test';
import { memorySource, memoryTarget } from '../../../test/fixtures';
import { rejection } from '../../../test/rejection';
import { noDelete, versionedS3 } from '../../../test/versioned-s3';
import type { BackupError } from '../../errors/backup-error';

const s3 = versionedS3();

describe('format 2 on S3', () => {
	test('a light verify sizes older objects from a listing', async () => {
		const { backups, identities } = await s3.bind(noDelete(s3.appendOnly()), {
			format: 2,
		});
		const a = await backups.create(memorySource({ a: 'one' }));
		const b = await backups.create(memorySource({ a: 'one', b: 'two' }), {
			kind: 'incremental',
			identities,
		});
		const light = () => backups.verify(b.id, { depth: 'light' });
		expect((await light()).chain).toEqual([b.id, a.id]);
		await s3.client().write(`nightly/app/${a.id}/0.age`, 'short');
		expect(((await rejection(light())) as BackupError).code).toBe('INTEGRITY');
	});

	test('brings back the direct holders, not the parents', async () => {
		const { backups, identities } = await s3.bind(noDelete(s3.appendOnly()), {
			format: 2,
		});
		const chained = { kind: 'incremental' as const, identities };
		const a = await backups.create(memorySource({ a: 'one' }));
		const b = await backups.create(memorySource({ a: 'two' }), chained);
		const c = await backups.create(
			memorySource({ a: 'two', b: 'three' }),
			chained,
		);
		const d = await backups.create(
			memorySource({ a: 'four', b: 'three' }),
			chained,
		);
		for (const { id } of [a, b, c, d]) await s3.hide(id);
		expect((await backups.unhide(d.id)).restored).toEqual([c.id, d.id]);
		const target = memoryTarget();
		await backups.restore(d.id, target, { identities });
		expect([...target.written.keys()]).toEqual(['a', 'b']);
	});
});
