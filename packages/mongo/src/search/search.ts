// Text search that matches each typed word INSIDE the stored words.
//
// Store the folded words of a document in a derived, indexed array
// (`searchWords(...)`), then query it with `searchFilter(typed)`: every typed
// word must occur somewhere inside one stored word, in any order. Accents,
// case and ligatures never matter, on either side.

import { foldedPattern } from './pattern';
import { escapeRegex, searchKey } from './text';

const NOT_WORD = /[^\p{L}\p{N}]+/u;
// Raw mode splits the text before it is folded, so a word keeps its marks.
const NOT_TYPED_WORD = /[^\p{L}\p{M}\p{N}]+/u;

/** The most typed words `searchFilter` keeps by default. */
export const DEFAULT_MAX_WORDS = 4;

/** The field `searchFilter` reads by default. */
export const DEFAULT_SEARCH_FIELD = 'searchWords';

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

// One pattern per typed word, from the word as typed: a folded Hangul
// syllable or vowel sign can not be matched against composed stored text.
function rawPatterns(typed: string, maxWords: number): RegExp[] {
	const patterns = new Map<string, RegExp>();
	for (const word of typed.normalize('NFC').split(NOT_TYPED_WORD)) {
		if (searchKey(word) === '') continue;
		const pattern = foldedPattern(word);
		patterns.set(pattern.source, pattern);
	}
	return [...patterns.values()].slice(0, maxWords);
}

export type SearchFilterOptions = {
	/**
	 * The field to query. `searchWords` by default. With `mode: 'raw'`, one
	 * field or an array of fields.
	 */
	field?: string | readonly string[];
	/** The typed words kept, the first ones. 4 by default. */
	maxWords?: number;
	/**
	 * `words` (default): the field is an array built by `searchWords`, queried
	 * with one `$all`. `text`: the field is one string built by `searchText`,
	 * queried with an `$and` of regular expressions. `raw`: the field(s) hold
	 * the text as typed (accents and case kept), queried with `foldedPattern`;
	 * words ANDed, each word in any of the fields. No index serves it well:
	 * use it on small or tenant-scoped collections.
	 */
	mode?: 'words' | 'text' | 'raw';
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
	if (mode === 'raw') {
		const fields = typeof field === 'string' ? [field] : [...field];
		if (fields.length === 0)
			throw new RangeError('searchFilter: raw mode needs at least one field');
		return {
			$and: rawPatterns(typed ?? '', maxWords).map((pattern) => ({
				$or: fields.map((f) => ({ [f]: pattern })),
			})),
		};
	}
	if (typeof field !== 'string')
		throw new TypeError('searchFilter: several fields need mode "raw"');
	const patterns = words.map((word) => new RegExp(escapeRegex(word)));
	if (mode === 'text')
		return { $and: patterns.map((pattern) => ({ [field]: pattern })) };
	return { [field]: { $all: patterns } };
}
