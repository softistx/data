/** `zINSTREAM` framing: each chunk behind its length, a zero length at the end. */

export const INSTREAM = Buffer.from('zINSTREAM\0');
export const END_OF_BODY = new Uint8Array(4);

const CHUNK = 64 * 1024;

/**
 * The frames of a chunk, none for an empty one, which would read as the end.
 * Each frame is a copy, so that its length and its bytes go in one write.
 */
export function* frames(chunk: Uint8Array): Generator<Buffer> {
	for (let at = 0; at < chunk.byteLength; at += CHUNK) {
		const part = chunk.subarray(at, at + CHUNK);
		const frame = Buffer.allocUnsafe(4 + part.byteLength);
		frame.writeUInt32BE(part.byteLength, 0);
		frame.set(part, 4);
		yield frame;
	}
}
