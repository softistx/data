import { describe, expect, test } from 'bun:test';
import { foldedPattern, searchFilter } from './index';

/** Whether raw mode finds `stored` for what was typed. */
function finds(typed: string, stored: string): boolean {
	const { $and = [] } = searchFilter(typed, { field: 'n', mode: 'raw' }) as {
		$and?: { $or: { n: RegExp }[] }[];
	};
	return (
		$and.length > 0 &&
		$and.every(({ $or }) => $or.some(({ n }) => n.test(stored)))
	);
}

const bytes = (pattern: RegExp) =>
	new TextEncoder().encode(pattern.source).length;

describe('raw mode on letters Unicode composes', () => {
	test.each([
		'Йод',
		'русский',
		'Ёлка',
		'άλφα',
		'ΟΔΟΣ',
		'ガイド',
		'ぱん',
		'한글',
		'हिन्दी',
		'বাংলো',
		'أحمد',
		'مُحَمَّد',
		'việt',
		'क़लम',
		'𠮷野',
		'ﬁn',
		'ĳs',
		'Maß',
		'sß',
	])('%j finds itself, stored composed or decomposed', (word) => {
		for (const typed of [word.normalize('NFC'), word.normalize('NFD')]) {
			expect(finds(typed, word.normalize('NFC'))).toBe(true);
			expect(finds(typed, word.normalize('NFD'))).toBe(true);
		}
	});

	test.each([
		['иод', 'Йод'],
		['йод', 'иод'],
		['елка', 'Ёлка'],
		['αλφα', 'Άλφα'],
		['かいと', 'がいど'],
		['カイト', 'ガイド'],
		['하', '한글'],
		['글', '한글'],
		['ʒ', 'Ǯ'],
		['viet', 'Việt'],
		['ete', 'été'],
		['artin', 'Martin'],
		['fin', 'ﬁn'],
	])('%j folds to %j, composed or decomposed', (typed, stored) => {
		expect(finds(typed, stored.normalize('NFC'))).toBe(true);
		expect(finds(typed, stored.normalize('NFD'))).toBe(true);
	});

	test('a letter or syllable does not match another', () => {
		expect(finds('и', 'н')).toBe(false);
		expect(finds('한', '하')).toBe(false);
		expect(finds('か', 'き')).toBe(false);
		expect(finds('한글', '한국')).toBe(false);
		// a letter beyond the first plane is two UTF-16 units, not two letters
		expect(finds('𞤢', 'x')).toBe(false);
		expect(finds('𠮷', 'x')).toBe(false);
	});

	test('every letter finds itself, composed or decomposed', () => {
		const missed: string[] = [];
		for (let code = 0; code <= 0x2fa1f; code++) {
			// CJK ideographs have no case and no decomposition: skip the bulk.
			if (code >= 0x3400 && code < 0xa000) continue;
			if (code >= 0x20000 && code < 0x2f800) continue;
			const char = String.fromCodePoint(code);
			if (!/\p{L}/u.test(char)) continue;
			const pattern = foldedPattern(char);
			if (
				!pattern.test(char.normalize('NFC')) ||
				!pattern.test(char.normalize('NFD'))
			)
				missed.push(code.toString(16));
		}
		expect(missed).toEqual([]);
	}, 30_000);

	test('a word keeps the letters of other scripts literal', () => {
		expect(foldedPattern('йод.*').test('йод 1')).toBe(false);
		expect(foldedPattern('(й|x)').test('й')).toBe(false);
		expect(foldedPattern('[한]').test('[한]')).toBe(true);
	});

	test.each(['a', 'o', 'oe', 'й', 'α', '한', 'क़', 'ệ', '𞤢', '𖵨'])(
		'a long word of %j stays within the server pattern limit',
		(char) => {
			expect(bytes(foldedPattern(char.repeat(5_000)))).toBeLessThan(32_000);
		},
	);
});
