/** How far a `create` has got. Both only ever grow. */
export interface CreateProgress {
	/** Bytes read from the source's entries, before compression. */
	read: number;
	/**
	 * Bytes the repositories have accepted, encrypted objects and manifest,
	 * added over all of them.
	 */
	uploaded: number;
}

/** Takes how many bytes of one object a repository has accepted so far. */
export type OnAccepted = (uploaded: number) => void;

/** One `create`'s counts, and the caller they are told to. */
export interface Progress {
	/** `stream`, its bytes counted as read. */
	reading(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array>;
	/**
	 * For one object of `size` bytes going to one repository: what its `put`
	 * reports to. `undefined` when nobody listens.
	 */
	upload(size: number): OnAccepted | undefined;
	/** The call is over: a `put` left behind says nothing more. */
	end(): void;
}

const silent: Progress = {
	reading: (stream) => stream,
	upload: () => undefined,
	end: () => {},
};

export function progressOf(
	onProgress: ((progress: CreateProgress) => void) | undefined,
	signal: AbortSignal | undefined,
): Progress {
	if (!onProgress) return silent;
	let read = 0;
	let uploaded = 0;
	let over = false;
	let warned = false;
	const tell = (): void => {
		// Nothing after an abort: a caller's stall timer is not started again.
		if (over || signal?.aborted) return;
		try {
			onProgress({ read, uploaded });
		} catch {
			if (warned) return;
			warned = true;
			process.emitWarning('create: onProgress threw, the backup goes on', {
				code: 'NxgtBackupProgress',
			});
		}
	};
	return {
		reading: (stream) =>
			stream.pipeThrough(
				new TransformStream<Uint8Array, Uint8Array>({
					transform(chunk, controller) {
						read += chunk.byteLength;
						tell();
						controller.enqueue(chunk);
					},
				}),
			),
		upload(size) {
			let counted = 0;
			return (total) => {
				const now = Math.min(total, size);
				if (!(now > counted)) return;
				uploaded += now - counted;
				counted = now;
				tell();
			};
		},
		end: () => {
			over = true;
		},
	};
}
