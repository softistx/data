import type { WorkerContext } from './context';

/** What `hearCancels` resolves with when the worker closed before it listened. */
export const noListener = async (): Promise<void> => undefined;

/**
 * Resolves once `ready` does (the client connecting in the background), or
 * when the worker closes, whichever is first. With no `ready` the client is
 * already connected, or it is the caller's to connect, and nothing waits.
 */
export function untilReady(
	context: Pick<WorkerContext, 'stopSleeping'>,
	ready: Promise<void> | undefined,
): Promise<void> {
	if (ready === undefined) return Promise.resolve();
	return new Promise<void>((resolve) => {
		const done = () => {
			context.stopSleeping.delete(done);
			resolve();
		};
		context.stopSleeping.add(done);
		void ready.then(done, done);
	});
}
