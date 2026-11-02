export interface FetchRetryOptions {
	fetch?: typeof fetch;
	attempts?: number;
	delay?: (ms: number) => Promise<void>;
}

/** A failure worth another try: a network or body-read failure, a 5xx or a 429. */
class TransientDownloadError extends Error {}

async function fetchArchive(
	url: string,
	fetcher: typeof fetch,
): Promise<Uint8Array> {
	let response: Response;
	let bytes: Uint8Array | undefined;
	try {
		response = await fetcher(url);
		if (response.ok) bytes = new Uint8Array(await response.arrayBuffer());
	} catch (cause) {
		throw new TransientDownloadError(
			`GET ${url} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
			{ cause },
		);
	}
	if (!response.ok || !bytes) {
		const message = `GET ${url} answered ${response.status}`;
		if (response.status >= 500 || response.status === 429) {
			throw new TransientDownloadError(message);
		}
		throw new Error(message);
	}
	return bytes;
}

/** Fetches and reads the whole archive, retrying transient failures with a growing pause. */
export async function fetchWithRetry(
	url: string,
	deps: FetchRetryOptions,
): Promise<Uint8Array> {
	const attempts = Math.max(1, Math.floor(deps.attempts ?? 4) || 1);
	const delay =
		deps.delay ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
	for (let attempt = 1; ; attempt++) {
		try {
			return await fetchArchive(url, deps.fetch ?? fetch);
		} catch (error) {
			if (!(error instanceof TransientDownloadError) || attempt >= attempts) {
				throw error;
			}
			await delay(500 * 2 ** (attempt - 1));
		}
	}
}
