import { describe, expect, test } from 'bun:test';
import type { Subscription } from '../channel/pubsub';
import { openLife } from '../queue/binding/life';
import { closeAll } from './close';
import type { InstanceContext, WiringContext } from './context';

describe('closeAll', () => {
	test('closes the clients and the other subscriptions when one subscription fails to close', async () => {
		const closed: string[] = [];
		const subscription = (name: string, fails: boolean): Subscription => ({
			channel: name,
			close: async () => {
				closed.push(name);
				if (fails) throw new Error(`${name} failed`);
			},
			[Symbol.asyncDispose]: async () => {},
		});
		let connectionClosed = false;
		let stopped = false;
		const instance = {
			background: {
				stop: () => {
					stopped = true;
				},
			},
			connection: {
				close: async () => {
					connectionClosed = true;
				},
			},
		} as unknown as InstanceContext;
		const ctx = {
			life: openLife(),
			subscriptions: new Set([
				subscription('a', true),
				subscription('b', false),
			]),
			instances: [instance],
		} as unknown as WiringContext;

		await expect(closeAll(ctx, undefined)).rejects.toThrow('a failed');
		expect(closed).toEqual(['a', 'b']);
		expect(stopped).toBe(true);
		expect(connectionClosed).toBe(true);
		expect(ctx.subscriptions.size).toBe(0);
	});
});
