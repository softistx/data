// Text search that matches each typed word INSIDE the stored words.
//
// Store the folded words of a document in a derived, indexed array
// (`searchWords(...)`), then query it with `searchFilter(typed)`: every typed
// word must occur somewhere inside one stored word, in any order. Accents,
// case and ligatures never matter, on either side.

const LIGATURES: Readonly<Record<string, string>> = {
	œ: 'oe',
	æ: 'ae',
	ß: 'ss',
	ĳ: 'ij',
	ﬁ: 'fi',
	ﬂ: 'fl',
};

const MARKS = /\p{M}+/gu;
const LIGATURE = /[œæßĳﬁﬂ]/gu;
const NOT_WORD = /[^\p{L}\p{N}]+/u;
const SPACES = /\s+/gu;
const REGEX_SPECIALS = /[.*+?^${}()|[\]\\\-/]/gu;

/** The most typed words `searchFilter` keeps by default. */
export const DEFAULT_MAX_WORDS = 4;

/** The field `searchFilter` reads by default. */
export const DEFAULT_SEARCH_FIELD = 'searchWords';

/**
 * Folds a text for comparison: Unicode NFD, combining marks dropped, lower
 * case, ligatures spelled out (`œ` becomes `oe`, `æ` `ae`, `ß` `ss`) and
 * whitespace collapsed to single spaces, trimmed.
 */
export function searchKey(text: string): string {
	return text
		.normalize('NFD')
		.replace(MARKS, '')
		.toLowerCase()
		.replace(LIGATURE, (c) => LIGATURES[c] ?? c)
		.replace(SPACES, ' ')
		.trim();
}

/**
 * The unique folded words of a text, split on anything that is not a letter
 * or a digit, in order of first appearance. Store it in a derived, indexed
 * array field.
 */
export function searchWords(text: string): string[] {
	const words = searchKey(text)
		.split(NOT_WORD)
		.filter((word) => word !== '');
	return [...new Set(words)];
}

/** Escapes a text so a regular expression matches it literally. */
export function escapeRegex(text: string): string {
	return text.replace(REGEX_SPECIALS, '\\$&');
}

/**
 * One normalised string for a collection that keeps a single text field:
 * every part folded (`null`, `undefined` and empty parts skipped; numbers
 * allowed) and joined by one space.
 */
export function searchText(
	...parts: ReadonlyArray<string | number | null | undefined>
): string {
	return parts
		.map((part) =>
			part === null || part === undefined ? '' : searchKey(String(part)),
		)
		.filter((part) => part !== '')
		.join(' ');
}

export type SearchFilterOptions = {
	/** The field to query. `searchWords` by default. */
	field?: string;
	/** The typed words kept, the first ones. 4 by default. */
	maxWords?: number;
	/**
	 * `words` (default): the field is an array built by `searchWords`, queried
	 * with one `$all`. `text`: the field is one string built by `searchText`,
	 * queried with an `$and` of regular expressions.
	 */
	mode?: 'words' | 'text';
};

/**
 * The filter for what a person typed: each typed word must occur anywhere
 * inside a stored word, words ANDed in any order. `{}` when nothing
 * searchable was typed, so it can be spread into a query unconditionally.
 */
export function searchFilter(
	typed: string | null | undefined,
	options: SearchFilterOptions = {},
): Record<string, unknown> {
	const {
		field = DEFAULT_SEARCH_FIELD,
		maxWords = DEFAULT_MAX_WORDS,
		mode = 'words',
	} = options;
	if (!Number.isInteger(maxWords) || maxWords < 1) {
		throw new RangeError(
			'searchFilter: maxWords must be a whole number of at least 1',
		);
	}
	const words = searchWords(typed ?? '').slice(0, maxWords);
	if (words.length === 0) return {};
	const patterns = words.map((word) => new RegExp(escapeRegex(word)));
	if (mode === 'text')
		return { $and: patterns.map((pattern) => ({ [field]: pattern })) };
	return { [field]: { $all: patterns } };
}
