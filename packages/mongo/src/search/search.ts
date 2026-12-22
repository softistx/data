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

const ACCENTED: Readonly<Record<string, string>> = {
	a: 'àáâãäåāăąǎ',
	c: 'çćĉċč',
	d: 'ďđ',
	e: 'èéêëēĕėęěẽ',
	g: 'ĝğġģ',
	h: 'ĥħ',
	i: 'ìíîïĩīĭįıǐ',
	j: 'ĵ',
	k: 'ķ',
	l: 'ĺļľŀł',
	n: 'ñńņňŉ',
	o: 'òóôõöøōŏőǒ',
	r: 'ŕŗř',
	s: 'śŝşšș',
	t: 'ţťŧț',
	u: 'ùúûüũūŭůűųǔ',
	w: 'ŵ',
	y: 'ýÿŷ',
	z: 'źżž',
};

const LETTER_CLASS: Readonly<Record<string, string>> = Object.fromEntries(
	Object.entries(ACCENTED).map(([base, forms]) => [base, `[${base}${forms}]`]),
);

// `oe`, `ae` and `ss` also match the ligature the stored text may hold.
const DIGRAPHS: Readonly<Record<string, string>> = {
	oe: 'œ',
	ae: 'æ',
	ss: 'ß',
};

// The combining marks a decomposed (NFD) text puts after a base letter:
// diacritics, and the two Japanese voiced marks. The characters themselves go
// into the pattern, not `\uXXXX` or `\p{M}`: MongoDB's PCRE2 has no `\u`, and
// the driver drops the `u` flag `\p{M}` needs in JavaScript.
const MARK_RUN = '[\u0300-\u036f\u3099\u309a]*';

function letterPattern(char: string): string {
	return LETTER_CLASS[char] ?? escapeRegex(char);
}

/**
 * An unanchored, case-insensitive `RegExp` for one typed word, to query a
 * field that holds the text as typed (accents and case kept): each base
 * letter also matches its accented forms (`e` finds `é`, `c` finds `ç`), and
 * `oe`, `ae` and `ss` also match `œ`, `æ` and `ß`. Combining marks between
 * two letters are skipped, so a decomposed (NFD) text, as macOS file names
 * often are, matches like a composed one. The word is folded with
 * `searchKey` first (so `Ç` and `é` work as typed) and regex specials are
 * escaped.
 */
export function foldedPattern(word: string): RegExp {
	const key = searchKey(word);
	const parts: string[] = [];
	for (let i = 0; i < key.length; i++) {
		const pair = key.slice(i, i + 2);
		const ligature = DIGRAPHS[pair];
		if (ligature) {
			parts.push(
				`(?:${letterPattern(pair[0] as string)}${MARK_RUN}${letterPattern(pair[1] as string)}|${ligature})`,
			);
			i++;
		} else {
			parts.push(letterPattern(key[i] as string));
		}
	}
	return new RegExp(parts.join(MARK_RUN), 'i');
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
			$and: words.map((word) => ({
				$or: fields.map((f) => ({ [f]: foldedPattern(word) })),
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
