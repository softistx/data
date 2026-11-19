/**
 * A raw channel carries strings under a runtime name: no schema, no JSON.
 * Checked by `tsc --noEmit`, never run.
 */
import { RedisClient } from 'bun';
import { createRawSubscriber, publishRaw, subscribe } from '../../src';
import { userCreated } from '../fixtures';

const client = new RedisClient('redis://127.0.0.1:1');
const subscriber = createRawSubscriber(client);

publishRaw(client, 'room:1', 'text');
// @ts-expect-error a raw message is a string, not an object
publishRaw(client, 'room:1', { a: 1 });
// @ts-expect-error a channel definition is not a runtime name
publishRaw(client, userCreated, 'x');

subscriber.subscribe('room:1', (raw: string) => void raw.length);
subscriber.subscribe('room:1', async (raw) => {
	await Promise.resolve(raw.length);
});
// @ts-expect-error the handler is given a string
subscriber.subscribe('room:1', (raw: number) => void raw);

const maybe: ((error: unknown) => void) | undefined = undefined as
	| ((error: unknown) => void)
	| undefined;
createRawSubscriber(client, { onError: maybe });

// subscribe takes a connection-error sink and a signal
subscribe(client, userCreated, () => undefined, {
	onConnectionError: (error: unknown) => void error,
	signal: new AbortController().signal,
});
const numberSink = (a: number) => void a;
subscribe(client, userCreated, () => undefined, {
	// @ts-expect-error the sink gets the error alone
	onConnectionError: numberSink,
});
