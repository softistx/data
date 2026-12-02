import { DataError, type DataErrorOptions } from './data-error';

/** `SearchNotEnabled`: the server runs without a search process (mongot). */
const SEARCH_NOT_ENABLED = 31082;
/** `Unrecognized pipeline stage name`, which an old server answers to `$search`. */
const UNRECOGNIZED_STAGE = 40324;
const SEARCH_STAGE =
	/\$(?:search|searchMeta|vectorSearch|listSearchIndexes)\b|mongot/i;

/**
 * Is this driver error MongoDB saying it has no search process to ask?
 *
 * A server without mongot answers `$search`, `$vectorSearch`, `$listSearchIndexes`
 * and the search-index commands with `SearchNotEnabled` (31082); one too old
 * to know the stage answers 40324, which only counts when the message names a
 * search stage.
 */
export function isSearchUnavailable(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) return false;
	const { code, message } = error as { code?: unknown; message?: unknown };
	if (code === SEARCH_NOT_ENABLED) return true;
	return (
		code === UNRECOGNIZED_STAGE &&
		typeof message === 'string' &&
		SEARCH_STAGE.test(message)
	);
}

/**
 * The server has no search process (mongot): a `$search` or `$vectorSearch`
 * stage, or a search index, cannot be served by it.
 *
 * `sync` does **not** throw it by default — a server without mongot is
 * reported as `searchIndexes.unavailable` and the rest of the sync goes on, so
 * a boot is never lost to a missing search node. It is thrown by `sync` with
 * `requireSearch: true`, and by `aggregateRead` when a search stage reaches a
 * server that cannot run it.
 */
export class SearchUnavailableError extends DataError {
	override name = 'SearchUnavailableError';
	override readonly code = 'SEARCH_UNAVAILABLE' as const;

	constructor(
		message = 'The server has no search process (mongot)',
		options: DataErrorOptions = {},
	) {
		super(message, options);
	}
}
