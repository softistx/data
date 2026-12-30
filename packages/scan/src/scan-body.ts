/** Feeding a whole body to a session, whatever shape the body has. */
import type { FedSession } from './session';
import type { ScanBody, Verdict } from './types';

type Source = Uint8Array | ReadableStreamDefaultReader<Uint8Array>;

function sourceOf(body: ScanBody): Source {
	if (body instanceof Uint8Array) return body;
	if (body instanceof ArrayBuffer) return new Uint8Array(body);
	if (body instanceof Blob) return body.stream().getReader();
	if (body instanceof ReadableStream) return body.getReader();
	throw new TypeError(
		'scan takes a Uint8Array, an ArrayBuffer, a Blob or a ReadableStream',
	);
}

/** The next chunk, or `undefined` as soon as the session needs none. */
function nextChunk(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	session: FedSession,
) {
	return new Promise<Awaited<ReturnType<typeof reader.read>> | undefined>(
		(resolve, reject) => {
			const stopListening = session.onSettled(() => resolve(undefined));
			reader.read().then(
				(result) => {
					stopListening();
					resolve(result);
				},
				(error: unknown) => {
					stopListening();
					reject(error);
				},
			);
		},
	);
}

async function drain(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	session: FedSession,
): Promise<void> {
	while (!session.settled) {
		const next = await nextChunk(reader, session);
		if (!next || next.done) return;
		await session.write(next.value);
	}
}

/**
 * The verdict on `body`. A stream is cancelled when the scan stops before its
 * end, without waiting for the cancellation, and its own error is thrown as it
 * is.
 */
export async function scanBody(
	open: () => Promise<FedSession>,
	body: ScanBody,
): Promise<Verdict> {
	const source = sourceOf(body);
	let session: FedSession | undefined;
	try {
		session = await open();
		if (source instanceof Uint8Array) await session.write(source);
		else await drain(source, session);
		return await session.end();
	} finally {
		session?.abort();
		// On a stream read to its end this does nothing.
		if (!(source instanceof Uint8Array)) source.cancel().catch(() => {});
	}
}
