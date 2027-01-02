/**
 * Where backups are kept. Keys are relative, `/`-separated paths that this
 * package builds — `<backup>/<id>/manifest.json` — and a repository stores
 * the bytes it is given under them, as they are.
 *
 * Write one for a store this package does not ship: each method below says
 * what the rest of the package relies on.
 */
export interface Repository {
	/**
	 * How this repository is named in outcomes and errors: `local`, `s3`, or
	 * the name you give it. Never a credential or a URL that holds one.
	 */
	readonly name: string;
	/**
	 * Stores the local file at `file` under `key`, **whole or not at all**
	 * once it resolves: the bytes are all there, and as durable as the store
	 * makes them. One that rejects may leave part of an object under `key`
	 * for a moment — never a key a manifest names, since the manifest goes
	 * last and only to a repository that took everything. Overwrites.
	 *
	 * `options.signal` is the caller's: a put may stop when it aborts, and
	 * reject. One that cannot is left to answer on its own — it is no longer
	 * waited for, and what it then stored is deleted.
	 *
	 * `options.onProgress`, given when the caller of `create` asked for
	 * progress, takes how many bytes of `file` the store has accepted so far
	 * — a total, not an increment. A repository that cannot tell calls
	 * nothing: the whole file is counted once `put` resolves.
	 */
	put(
		key: string,
		file: string,
		options?: {
			signal?: AbortSignal | undefined;
			onProgress?: ((uploaded: number) => void) | undefined;
		},
	): Promise<void>;
	/** The bytes under `key`, or `undefined` when there are none. */
	get(key: string): Promise<ReadableStream<Uint8Array> | undefined>;
	/** Every key that starts with `prefix`, in any order. */
	list(prefix: string): AsyncIterable<string>;
	/**
	 * Every key that starts with `prefix` with its size in bytes, in any
	 * order. Optional: a light `verify` checks with it the objects it does not
	 * read, and without it reads them all.
	 */
	listSized?(prefix: string): AsyncIterable<{ key: string; size: number }>;
	/** Removes `key`. Removing a key that is not there is not an error. */
	delete(key: string): Promise<void>;
	/**
	 * `true` when the store keeps what `delete` removes and the credentials
	 * may not be allowed to `delete` at all: a lock that cannot be removed
	 * is then overwritten as already expired.
	 */
	readonly appendOnly?: boolean | undefined;
	/**
	 * Every version the store keeps, for one that keeps them. `listHidden`
	 * and `unhide` need it; nothing else does.
	 */
	readonly history?: RepositoryHistory | undefined;
}

/** One version of a key, or the marker that hides it. */
export interface ObjectVersion {
	key: string;
	versionId: string;
	/** A delete marker: the key is hidden from this moment on. */
	hidden: boolean;
	/** Whether it is the key's current state. */
	latest: boolean;
	at: Date;
	/** In bytes; 0 for a marker. */
	size: number;
	etag?: string | undefined;
}

/** What a store that keeps old versions can still give back. */
export interface RepositoryHistory {
	/**
	 * Every version and marker of every key that starts with `prefix`. The
	 * versions of one key come newest first.
	 */
	list(prefix: string): AsyncIterable<ObjectVersion>;
	/** The bytes of one version, or `undefined` when it is gone. */
	get(
		key: string,
		versionId: string,
	): Promise<ReadableStream<Uint8Array> | undefined>;
}
