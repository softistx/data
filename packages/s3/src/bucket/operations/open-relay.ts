import { readFailure } from './fetch-object';

/**
 * The response body, re-exposed so that a failure reading it is rethrown
 * without the signed URL, and cancelling it aborts the request. `skip` and
 * `take` cut a body from a service that answered a range with the whole
 * object.
 */
export function relay(
	key: string,
	body: ReadableStream<Uint8Array> | null,
	cancel: AbortController,
	skip = 0,
	take = Number.POSITIVE_INFINITY,
): ReadableStream<Uint8Array> {
	const reader = body?.getReader();
	let toSkip = skip;
	let toTake = take;
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (!reader || toTake <= 0) {
				controller.close();
				cancel.abort();
				return;
			}
			try {
				for (;;) {
					const next = await reader.read();
					if (next.done) return controller.close();
					let chunk = next.value;
					if (toSkip > 0) {
						const dropped = Math.min(toSkip, chunk.length);
						toSkip -= dropped;
						chunk = chunk.subarray(dropped);
					}
					if (chunk.length === 0) continue;
					if (chunk.length > toTake) chunk = chunk.subarray(0, toTake);
					toTake -= chunk.length;
					controller.enqueue(chunk);
					if (toTake <= 0) cancel.abort();
					return;
				}
			} catch (reason) {
				if (cancel.signal.aborted && toTake <= 0) return controller.close();
				controller.error(readFailure(reason, key));
			}
		},
		cancel: async (reason) => {
			cancel.abort();
			await reader?.cancel(reason).catch(() => undefined);
		},
	});
}
