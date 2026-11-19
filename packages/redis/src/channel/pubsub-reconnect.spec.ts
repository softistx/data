import { describe, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import {
	eventually,
	subscribed,
	useRedis,
	userCreated,
} from '../../test/fixtures';
import { proxy } from '../../test/proxy';
import * as channels from '../../test/wiring/channels';
import { defineRedis } from '../wiring/config/define-redis';
import { openRedis } from '../wiring/open-redis';
import { publish, subscribe } from './pubsub';

const servers = useRedis();
const ada = { id: 'u1', email: 'ada@example.com', seats: 1 };

/** Drops every subscriber connection, as a network cut or a failover would. */
async function dropSubscribers(): Promise<void> {
	await servers.redis.client.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
}

describe('typed subscribe after a drop', () => {
	test('top-level subscribe delivers again after the connection was killed', async () => {
		const seen: unknown[] = [];
		await using _running = await subscribe(
			servers.redis.client,
			userCreated,
			(user) => void seen.push(user),
		);
		await subscribed(servers.redis.client, 'user.created');
		await dropSubscribers();
		await eventually(async () => {
			await subscribed(servers.redis.client, 'user.created');
			return true;
		}, true);
		await eventually(async () => {
			await publish(servers.redis.client, userCreated, ada);
			return seen.length > 0;
		}, true);
		// once per message: a restore must not leave two listeners
		await Bun.sleep(100);
		seen.length = 0;
		await publish(servers.redis.client, userCreated, ada);
		await eventually(() => seen.length, 1);
		await Bun.sleep(100);
		expect(seen.length).toBe(1);
	});

	test('channels.<key>.subscribe delivers again after the connection was killed', async () => {
		const redis = servers.track(
			await openRedis(defineRedis({ uri: servers.redis.uri, channels })),
		);
		const seen: unknown[] = [];
		await redis.channels.created.subscribe(
			(payload) => void seen.push(payload),
		);
		await dropSubscribers();
		await eventually(async () => {
			await redis.channels.created.publish(ada);
			return seen.length > 0;
		}, true);
	});

	test('it resumes after an outage longer than the client retries', async () => {
		const target = new URL(servers.redis.uri);
		let cut = proxy(target);
		const port = cut.port;
		const viaProxy = new RedisClient(`redis://127.0.0.1:${port}`, {
			maxRetries: 1,
		});
		await viaProxy.connect();
		const seen: unknown[] = [];
		const running = await subscribe(
			viaProxy,
			userCreated,
			(user) => void seen.push(user),
			{ onError: () => undefined },
		);
		const quiet = console.error;
		console.error = () => undefined;
		try {
			await subscribed(servers.redis.client, 'user.created');
			cut.stop(true);
			await Bun.sleep(1500);
			cut = proxy(target, port);
			await eventually(async () => {
				await subscribed(servers.redis.client, 'user.created');
				return true;
			}, true);
			// the old connection may still count at the server for a moment
			await eventually(async () => {
				await publish(servers.redis.client, userCreated, ada);
				return seen.length > 0;
			}, true);
		} finally {
			console.error = quiet;
			await running.close();
			viaProxy.close();
			cut.stop(true);
		}
	});

	test('subscriptions on one client share one connection, closed with the last', async () => {
		const count = async () => {
			const list = (await servers.redis.client.send('CLIENT', [
				'LIST',
				'TYPE',
				'pubsub',
			])) as string;
			return list.split('\n').filter(Boolean).length;
		};
		const base = await count();
		const first = await subscribe(servers.redis.client, userCreated, () => {});
		const second = await subscribe(servers.redis.client, userCreated, () => {});
		expect(await count()).toBe(base + 1);
		await first.close();
		expect(await count()).toBe(base + 1);
		await second.close();
		await eventually(count, base);
	});
});
