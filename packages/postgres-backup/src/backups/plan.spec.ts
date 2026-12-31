import { describe, expect, test } from 'bun:test';
import type { BackupInfo } from '@softistx/backup';
import { chosenBackup, drillName } from './plan';

const at = (id: string, day: number) =>
	({ id, createdAt: new Date(Date.UTC(2030, 0, day)) }) as BackupInfo;
const backups = [at('third', 3), at('first', 1), at('second', 2)];
const thrown = (run: () => unknown): unknown => {
	try {
		run();
	} catch (error) {
		return error;
	}
	return undefined;
};

describe('which backup', () => {
	test('is the newest, the newest at or before a time, or the id given', () => {
		expect(chosenBackup(backups, undefined, 'restore')).toBe('third');
		const second = new Date(Date.UTC(2030, 0, 2));
		expect(chosenBackup(backups, second, 'restore')).toBe('second');
		expect(chosenBackup(backups, 'first', 'restore')).toBe('first');
		expect(chosenBackup([], 'any', 'restore')).toBe('any');
	});

	test('is NOT_FOUND when there is none, and at has to be a date', () => {
		expect(thrown(() => chosenBackup([], undefined, 'drill'))).toMatchObject({
			code: 'NOT_FOUND',
			message: 'drill: the repository holds no backup yet',
		});
		expect(
			thrown(() => chosenBackup(backups, new Date(0), 'restore')),
		).toMatchObject({ code: 'NOT_FOUND' });
		expect(
			thrown(() => chosenBackup(backups, new Date('x'), 'restore')),
		).toBeInstanceOf(TypeError);
	});

	test('a drill database has a name PostgreSQL does not cut', () => {
		expect(drillName()).toMatch(/^nxgt_drill_[0-9a-f]{32}$/);
		expect(drillName()).not.toBe(drillName());
	});
});
