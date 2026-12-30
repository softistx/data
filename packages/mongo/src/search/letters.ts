// Letters with no canonical decomposition to their base letter (a stroke, a
// bar, no dot, or a compatibility decomposition only), lower case. The one
// table of them: the stored key and the raw patterns both fold through it.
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
