/** Why the server could not look through a body. */
export type UnscannableReason = 'encrypted' | 'limits' | 'too-large';

/**
 * What the scanner answered. It is data: nothing here is thrown.
 * `unscannable` is not `clean`: decide what your application does with it.
 */
export type Verdict =
	| { readonly status: 'clean' }
	| { readonly status: 'infected'; readonly signature: string }
	| { readonly status: 'unscannable'; readonly reason: UnscannableReason };

/** What `scan` takes. A string is not a body: encode it first. */
export type ScanBody =
	Uint8Array | ArrayBuffer | Blob | ReadableStream<Uint8Array>;

export interface ScannerOptions {
	/** The host name or IP address (IPv4 or IPv6) of `clamd`. */
	host?: string | undefined;
	/** `clamd`'s `TCPSocket`. Default 3310. */
	port?: number | undefined;
	/** `clamd`'s `LocalSocket`, instead of `host` and `port`. */
	path?: string | undefined;
	/** How long a connection may take. Default 5000. */
	connectTimeoutMs?: number | undefined;
	/** How long one scan or command may take, connection included. Default 120000. */
	timeoutMs?: number | undefined;
	/** A body longer than this is `unscannable`, `too-large`. Default: no limit of the client's. */
	maxBytes?: number | undefined;
}

export interface ScanOptions {
	signal?: AbortSignal | undefined;
	/** Replaces the scanner's `timeoutMs` for this call. */
	timeoutMs?: number | undefined;
}

/** A scan fed chunk by chunk. */
export interface ScanSession {
	/** Sends a chunk, waiting while the server is not keeping up. */
	write(chunk: Uint8Array): Promise<void>;
	/** Says the body is complete, and waits for the verdict. */
	end(): Promise<Verdict>;
	/** Gives the scan up. Safe to call twice, and after a verdict. */
	abort(): void;
}

export interface ScannerVersion {
	/** The engine's version, `1.5.5`. */
	readonly engine: string;
	/** The number of the signature database, when one is loaded. */
	readonly signatures?: number | undefined;
	/** The database's date as the server writes it, in its own time zone. */
	readonly signatureDate?: string | undefined;
}

export interface Scanner {
	scan(body: ScanBody, options?: ScanOptions): Promise<Verdict>;
	open(options?: ScanOptions): Promise<ScanSession>;
	ping(options?: ScanOptions): Promise<void>;
	version(options?: ScanOptions): Promise<ScannerVersion>;
}
