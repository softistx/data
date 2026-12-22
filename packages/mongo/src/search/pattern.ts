// The regular expression `raw` mode matches against text stored as typed.

import { baseLetter, DIGRAPHS, LETTER_CLASS, otherClass } from './folding';
import { escapeRegex, searchKey } from './text';

// The combining marks a decomposed (NFD) text may put after a base letter:
// diacritics, and the two Japanese voiced marks. A typed word's own marks are
// added where they were typed (vowel signs, for instance). The characters
// themselves go into the pattern, not `\uXXXX` or `\p{M}`: MongoDB's PCRE2 has
// no `\u`, and the driver drops the `u` flag `\p{M}` needs in JavaScript.
const MARKS_SKIPPED = '̀-゙゚ͯ';
const SKIPPED = new RegExp(`[${MARKS_SKIPPED}]`);
const MARK = /\p{M}/gu;
const CLUSTER = /\P{M}\p{M}*/gu;
const SPACES = /\s+/gu;

// Past these, the rest of a word (or of a letter's marks) is left out: the
// pattern then finds a little more, and stays within the server's limit.
const MAX_LETTERS = 256;
const MAX_MARKS = 8;

// One typed letter (two when it was typed as a ligature) and the marks a
// stored text may hold after it.
type Letter = { readonly key: string; readonly marks: string };

function markRun(marks: readonly string[]): string {
	const own = [...new Set(marks)]
		.filter((mark) => !SKIPPED.test(mark))
		.slice(0, MAX_MARKS);
	const short = own.filter((mark) => mark.length === 1).join('');
	const long = own.filter((mark) => mark.length > 1);
	const set = `[${MARKS_SKIPPED}${short}]`;
	return long.length === 0 ? `${set}*` : `(?:${[set, ...long].join('|')})*`;
}

function lettersOf(word: string): Letter[] {
	const text = word.replace(SPACES, ' ').trim().normalize('NFC');
	return (text.match(CLUSTER) ?? []).flatMap((cluster) => {
		const split = cluster.normalize('NFD');
		const base = split.replace(MARK, '').normalize('NFC');
		const marks = markRun([
			...(cluster.match(MARK) ?? []),
			...(split.match(MARK) ?? []),
		]);
		const key = base === ' ' ? base : searchKey(base).normalize('NFC');
		const chars = Array.from(key, baseLetter);
		// A typed ligature stays one unit, so its letters pair with each other.
		if (DIGRAPHS[chars.join('')]) return [{ key: chars.join(''), marks }];
		return chars.map((char) => ({ key: char, marks }));
	});
}

// A Korean syllable is composed by rule: the stored text holds it as one code
// point, or as its letters (NFD). One typed without a final consonant also
// finds the syllables that add one, as it does in NFD text.
function syllablePattern(char: string, code: number): string {
	const open = (code - 0xac00) % 28 === 0;
	const composed = open ? `[${char}-${String.fromCodePoint(code + 27)}]` : char;
	return `(?:${composed}|${char.normalize('NFD')})`;
}

function letterPattern(char: string): string {
	const latin = LETTER_CLASS[char];
	if (latin) return latin;
	const code = char.codePointAt(0) as number;
	if (code >= 0xac00 && code <= 0xd7a3) return syllablePattern(char, code);
	const one = otherClass(char, escapeRegex(char));
	// The few other letters Unicode composes from letters (Kirat Rai vowels).
	const split = char.normalize('NFD');
	return split === char ? one : `(?:${one}|${escapeRegex(split)})`;
}

function digraphPattern(pair: string, between: string): string {
	const [first = '', second = ''] = pair;
	return `(?:${letterPattern(first)}${between}${letterPattern(second)}|${DIGRAPHS[pair]})`;
}

/**
 * An unanchored, case-insensitive `RegExp` for one typed word, to query a
 * field that holds the text as typed (accents and case kept): each base
 * letter also matches its accented forms (`e` finds `é` and `ệ`, `и` finds
 * `й`, `d` finds `đ`, `o` finds `ø`), and `oe`, `ae`, `ss`, `ij`, `fi` and
 * `fl` also match their ligature. Combining marks between two letters are
 * skipped, so a decomposed (NFD) text, as macOS file names often are, matches
 * like a composed one. The typed word is folded as `searchKey` does (so `Ç`
 * and `é` work as typed) and regex specials are escaped. Only the first 256
 * letters of a word are kept.
 */
export function foldedPattern(word: string): RegExp {
	const letters = lettersOf(word).slice(0, MAX_LETTERS);
	let source = '';
	let between = '';
	for (let i = 0; i < letters.length; i++) {
		const { key, marks } = letters[i] as Letter;
		const next = letters[i + 1];
		source += between;
		between = marks;
		if (DIGRAPHS[key]) {
			source += digraphPattern(key, marks);
		} else if (next && DIGRAPHS[key + next.key]) {
			source += digraphPattern(key + next.key, marks);
			between = next.marks;
			i++;
		} else {
			source += letterPattern(key);
		}
	}
	return new RegExp(source, 'i');
}
