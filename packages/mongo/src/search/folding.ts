// The regex classes `foldedPattern` uses: for each base letter, every Latin
// letter that folds to it, read from Unicode data rather than listed by hand.

const MARKS = /\p{M}+/gu;

// Latin-1 and Latin Extended-A/B, then Latin Extended Additional (stacked
// diacritics, as in Vietnamese).
const LATIN_RANGES = [
	[0x00c0, 0x024f],
	[0x1e00, 0x1eff],
] as const;

// Letters with no canonical decomposition to their base letter (a stroke, a
// bar, no dot, or a compatibility decomposition only), lower case.
const UNDECOMPOSED: Readonly<Record<string, string>> = {
	ƀ: 'b',
	ȼ: 'c',
	đ: 'd',
	ð: 'd',
	ǥ: 'g',
	ħ: 'h',
	ı: 'i',
	ł: 'l',
	ŀ: 'l',
	ŉ: 'n',
	ø: 'o',
	ſ: 's',
	ŧ: 't',
	ƶ: 'z',
};

/** The letter a lower-case, mark-free character counts as. */
export function baseLetter(char: string): string {
	return UNDECOMPOSED[char] ?? char;
}

function foldOf(char: string): string {
	return baseLetter(char.normalize('NFD').replace(MARKS, '').toLowerCase());
}

// Code points by the letter they fold to, in ascending order.
function collectForms(): Map<string, number[]> {
	const forms = new Map<string, number[]>();
	for (const [from, to] of LATIN_RANGES) {
		for (let code = from; code <= to; code++) {
			const fold = foldOf(String.fromCodePoint(code));
			const codes = forms.get(fold);
			if (codes) codes.push(code);
			else forms.set(fold, [code]);
		}
	}
	return forms;
}

// Consecutive code points become `x-y`: MongoDB limits a pattern's length.
// The characters themselves go in, since its PCRE2 has no `\u`.
function classBody(codes: readonly number[]): string {
	let body = '';
	for (let start = 0; start < codes.length; ) {
		let end = start;
		while (codes[end + 1] === (codes[end] as number) + 1) end++;
		const run = codes.slice(start, end + 1);
		body +=
			run.length > 2
				? `${String.fromCodePoint(run[0] as number)}-${String.fromCodePoint(run.at(-1) as number)}`
				: String.fromCodePoint(...run);
		start = end + 1;
	}
	return body;
}

const FORMS = collectForms();

/** `a` to `z`, each as a class of the letter and its Latin forms. */
export const LETTER_CLASS: Readonly<Record<string, string>> =
	Object.fromEntries(
		Array.from('abcdefghijklmnopqrstuvwxyz', (letter) => [
			letter,
			`[${letter}${classBody(FORMS.get(letter) ?? [])}]`,
		]),
	);

// `oe`, `ae` and `ss` also match the ligature the stored text may hold.
export const DIGRAPHS: Readonly<Record<string, string>> = {
	oe: '[œŒ]',
	ae: `[${classBody(FORMS.get('æ') ?? [])}]`,
	ss: `[${classBody(FORMS.get('ß') ?? [])}]`,
};
