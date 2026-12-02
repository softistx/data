import { expect, test } from 'bun:test';
import { changeOf, type Event } from './events';

test('a replayed create never carries `temp`, which MongoDB 9.0 refuses', () => {
	const event = {
		operationType: 'create',
		ns: { db: 'd', coll: 'c' },
		operationDescription: { temp: true, capped: true, size: 64 },
	} as unknown as Event;
	expect(changeOf(event, 'd')).toEqual({
		op: 'create',
		coll: 'c',
		options: { capped: true, size: 64 },
	});
});
