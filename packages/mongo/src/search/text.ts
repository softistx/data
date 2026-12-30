// The fold every search mode shares, and the escaping of typed text.

import { baseLetter } from './letters';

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
const SPACES = /\s+/gu;
const REGEX_SPECIALS = /[.*+?^${}()|[\]\\\-/]/gu;

/**
 * Folds a text for comparison: Unicode NFD, combining marks dropped, lower
 * case, ligatures spelled out (`œ` becomes `oe`, `æ` `ae`, `ß` `ss`), the
 * letters Unicode does not decompose as their base letter (`đ` and `ð` become
 * `d`, `ø` `o`, `ł` `l`) and whitespace collapsed to single spaces, trimmed.
 */
export function searchKey(text: string): string {
	const lower = text.normalize('NFD').replace(MARKS, '').toLowerCase();
	return Array.from(lower, baseLetter)
		.join('')
		.replace(LIGATURE, (c) => LIGATURES[c] ?? c)
		.replace(SPACES, ' ')
		.trim();
}

/** Escapes a text so a regular expression matches it literally. */
export function escapeRegex(text: string): string {
	return text.replace(REGEX_SPECIALS, '\\$&');
}
