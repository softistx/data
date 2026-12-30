import { describe, expect, test } from 'bun:test';
import {
	escapeRegex,
	foldedPattern,
	searchFilter,
	searchKey,
	searchText,
	searchWords,
} from './index';

/** Applies a `searchFilter` result to stored documents, as MongoDB would. */
function run<T extends Record<string, unknown>>(
	filter: Record<string, unknown>,
	docs: T[],
) {
	const matches = (
		doc: Record<string, unknown>,
		f: Record<string, unknown>,
	): boolean =>
		Object.entries(f).every(([key, cond]) => {
			if (key === '$and')
				return (cond as Record<string, unknown>[]).every((c) =>
					matches(doc, c),
				);
			if (key === '$or')
				return (cond as Record<string, unknown>[]).some((c) => matches(doc, c));
			const value = doc[key];
			const values = Array.isArray(value) ? value : [value];
			if (cond instanceof RegExp)
				return values.some((v) => typeof v === 'string' && cond.test(v));
			const all = (cond as { $all: RegExp[] }).$all;
			return all.every((re) =>
				values.some((v) => typeof v === 'string' && re.test(v)),
			);
		});
	return docs.filter((d) => matches(d, filter));
}

type Person = { name: string; searchWords: string[]; text: string };
const person = (name: string, extra = ''): Person => ({
	name,
	searchWords: searchWords(`${name} ${extra}`),
	text: searchText(name, extra),
});
const docs: Person[] = [
	person('Éloïse Martin', 'eloise@example.org 0612345678'),
	person('Loetitia Dupont'),
	person('Jean-Pierre Durand'),
];
const names = (typed: string, opts = {}) =>
	run(searchFilter(typed, opts), docs).map((d) => d.name);

describe('searchKey', () => {
	test('folds accents, case, ligatures and spaces', () => {
		expect(searchKey('  Éloïse   MARTIN ')).toBe('eloise martin');
		expect(searchKey('Lœtitia')).toBe(searchKey('Loetitia'));
		expect(searchKey('Æon Straße')).toBe('aeon strasse');
	});

	test('folds the letters Unicode does not decompose, as raw mode does', () => {
		expect(searchKey('đ Đ ð Ð ø Ø ł Ł ħ Ħ ŧ Ŧ ı')).toBe(
			'd d d d o o l l h h t t i',
		);
		expect(searchKey('ƀ ȼ ǥ ŀ ŉ ſ ƶ ǿ')).toBe('b c g l n s z o');
		expect(searchWords('Đức Søren Łódź')).toEqual(['duc', 'soren', 'lodz']);
	});

	test('a typed word and a stored one meet with or without the stroke', () => {
		const stored = [person('Søren Đức')];
		for (const typed of ['soren duc', 'Søren Đức']) {
			for (const [field, mode] of [
				['searchWords', 'words'],
				['text', 'text'],
			] as const)
				expect(run(searchFilter(typed, { field, mode }), stored)).toEqual(
					stored,
				);
		}
	});
});

describe('searchWords', () => {
	test('splits on non letters and digits, unique, in order', () => {
		expect(searchWords('Jean-Pierre, jean_Pierre 42')).toEqual([
			'jean',
			'pierre',
			'42',
		]);
		expect(searchWords('   ')).toEqual([]);
	});
});

describe('escapeRegex', () => {
	test('escapes metacharacters', () => {
		const text = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o';
		expect(new RegExp(escapeRegex(text)).test(text)).toBe(true);
		expect(new RegExp(escapeRegex('a.c')).test('abc')).toBe(false);
	});
});

describe('searchText', () => {
	test('joins folded parts and skips empty ones', () => {
		expect(searchText('Éloïse', null, undefined, '', 'Martin', 12)).toBe(
			'eloise martin 12',
		);
	});
});

describe('searchFilter', () => {
	test('shape', () => {
		const f = searchFilter('ab cd') as { searchWords: { $all: RegExp[] } };
		expect(f.searchWords.$all.map(String)).toEqual(['/ab/', '/cd/']);
	});
	test('matches inside words, in any order', () => {
		expect(names('artin')).toEqual(['Éloïse Martin']);
		expect(names('mar el')).toEqual(['Éloïse Martin']);
		expect(names('el mar')).toEqual(['Éloïse Martin']);
		expect(names('MARTIN')).toEqual(['Éloïse Martin']);
	});
	test('ligatures and accents fold on both sides', () => {
		expect(names('Lœtitia')).toEqual(['Loetitia Dupont']);
		expect(names('eloïse')).toEqual(['Éloïse Martin']);
	});
	test('hyphenated typed words split', () => {
		expect(names('jean-pierre')).toEqual(['Jean-Pierre Durand']);
		expect(names('pierre jean')).toEqual(['Jean-Pierre Durand']);
	});
	test('partial number and email', () => {
		expect(names('0612')).toEqual(['Éloïse Martin']);
		expect(names('eloise@exam')).toEqual(['Éloïse Martin']);
	});
	test('metacharacters are literal', () => {
		// punctuation is never a searchable word, so it can not act as a pattern
		expect(searchFilter('.*')).toEqual({});
		expect(names('.*martin')).toEqual(['Éloïse Martin']);
		expect(searchFilter('a+b')).toEqual(searchFilter('a b'));
	});
	test('a word with no match excludes the document', () => {
		expect(names('martin zzz')).toEqual([]);
	});
	test('maxWords keeps the first words', () => {
		const f = searchFilter('a b c d e', {}) as {
			searchWords: { $all: RegExp[] };
		};
		expect(f.searchWords.$all).toHaveLength(4);
		const g = searchFilter('a b c', { maxWords: 2 }) as {
			searchWords: { $all: RegExp[] };
		};
		expect(g.searchWords.$all.map(String)).toEqual(['/a/', '/b/']);
		expect(() => searchFilter('a', { maxWords: 0 })).toThrow(RangeError);
	});
	test('nothing searchable gives {}', () => {
		expect(searchFilter('')).toEqual({});
		expect(searchFilter('  -- ')).toEqual({});
		expect(searchFilter(undefined)).toEqual({});
	});
	test('text mode and custom field', () => {
		const f = searchFilter('mar el', { field: 'text', mode: 'text' }) as {
			$and: unknown[];
		};
		expect(f.$and).toHaveLength(2);
		expect(run(f, docs).map((d) => d.name)).toEqual(['Éloïse Martin']);
		expect(searchFilter('x', { field: 'k' })).toHaveProperty('k.$all');
	});
});

describe('foldedPattern and raw mode', () => {
	test('an unaccented letter matches accented forms', () => {
		expect(foldedPattern('e').test('Éloïse')).toBe(true);
		expect(foldedPattern('eloise').test('Éloïse Martin')).toBe(true);
		expect(foldedPattern('z').test('Éloïse')).toBe(false);
	});
	test('oe, ae and ss match their ligatures', () => {
		expect(foldedPattern('oe').test('cœur')).toBe(true);
		expect(foldedPattern('coeur').test('Cœur')).toBe(true);
		expect(foldedPattern('ae').test('Æther')).toBe(true);
		expect(foldedPattern('strasse').test('Straße')).toBe(true);
		expect(foldedPattern('oe').test('poème')).toBe(true);
	});
	test('a typed accent or capital is folded first', () => {
		expect(foldedPattern('Ç').test('facade')).toBe(true);
		expect(foldedPattern('ç').test('Façade')).toBe(true);
		expect(foldedPattern('É').test('ecole')).toBe(true);
	});
	test('is unanchored and case-insensitive', () => {
		expect(foldedPattern('artin').test('MARTIN')).toBe(true);
		expect(foldedPattern('artin').flags).toBe('i');
	});
	test('regex specials are escaped', () => {
		expect(foldedPattern('a.b').test('axb')).toBe(false);
		expect(foldedPattern('a.b').test('a.b')).toBe(true);
		expect(foldedPattern('(x').test('(x')).toBe(true);
		expect(() => foldedPattern('[*+?^$|\\')).not.toThrow();
	});
	const docs = [
		{ name: 'Éloïse Martin', city: 'Besançon' },
		{ name: 'Jean Dupont', city: 'Nîmes' },
	];
	test('empty query gives {}', () => {
		expect(searchFilter('', { field: 'name', mode: 'raw' })).toEqual({});
		expect(searchFilter(null, { field: ['name'], mode: 'raw' })).toEqual({});
	});
	test('one field', () => {
		const f = searchFilter('eloise mar', { field: 'name', mode: 'raw' });
		expect(run(f, docs).map((d) => d.name)).toEqual(['Éloïse Martin']);
	});
	test('words are ANDed, each in any of the fields', () => {
		const opts = { field: ['name', 'city'], mode: 'raw' } as const;
		const f = searchFilter('martin besancon', opts) as { $and: unknown[] };
		expect(f.$and).toHaveLength(2);
		expect(run(f, docs).map((d) => d.name)).toEqual(['Éloïse Martin']);
		expect(run(searchFilter('martin nimes', opts), docs)).toEqual([]);
		expect(run(searchFilter('dupont nimes', opts), docs)).toHaveLength(1);
	});
	test('maxWords applies and several fields need raw mode', () => {
		const f = searchFilter('a b c', {
			field: 'n',
			mode: 'raw',
			maxWords: 2,
		}) as { $and: unknown[] };
		expect(f.$and).toHaveLength(2);
		expect(() => searchFilter('a', { field: ['x', 'y'] })).toThrow(TypeError);
	});
});

describe('raw mode on text stored in NFD', () => {
	const stored = 'Résumé Ça Ælfric Straße 2024';
	const docs = [
		{ name: stored.normalize('NFC'), form: 'NFC' },
		{ name: stored.normalize('NFD'), form: 'NFD' },
	];
	const forms = (typed: string) =>
		run(searchFilter(typed, { field: 'name', mode: 'raw' }), docs).map(
			(d) => d.form,
		);

	test.each([
		'resume',
		'résumé',
		'RÉSUMÉ'.normalize('NFD'),
		'esu',
		'ca resume',
		'aelfric',
		'strasse',
		'2024 sum',
	])('%j finds both compositions', (typed) => {
		expect(forms(typed)).toEqual(['NFC', 'NFD']);
	});

	test('the marks of a digraph are skipped too', () => {
		expect(foldedPattern('oe').test('o\u0302e')).toBe(true);
		expect(foldedPattern('ss').test('s\u0301s')).toBe(true);
	});

	test('only combining marks are skipped', () => {
		expect(foldedPattern('rs').test('re\u0301s')).toBe(false);
		expect(foldedPattern('ab').test('a b')).toBe(false);
	});

	test('a kana voiced mark is skipped', () => {
		expect(foldedPattern('かき').test('がき'.normalize('NFD'))).toBe(true);
	});
});

describe('foldedPattern on stacked and base-letter accents', () => {
	const finds = (typed: string, stored: string) =>
		foldedPattern(typed).test(stored);

	test.each([
		['nguyen', 'Nguyễn'],
		['viet', 'Việt Nam'],
		['duc', 'Đức'],
		['nguyen', 'NGUYỄN'],
		['nguyen duc', 'Nguyen Duc'],
		['phuong', 'Phương'],
		['hoa', 'Hòa'],
		['soren', 'Søren'],
		['lodz', 'Łódź'],
		['lodz', 'ŁÓDŹ'],
		['oe', 'Øe'],
		['gudmundsson', 'Guðmundsson'],
		['hamrun', 'Ħamrun'],
		['istanbul', 'İstanbul'],
		['isik', 'Işık'],
		['strasse', 'STRAẞE'],
		['aero', 'Ǽro'],
	])('%j finds %j, composed or decomposed', (typed, stored) => {
		expect(finds(typed, stored.normalize('NFC'))).toBe(true);
		expect(finds(typed, stored.normalize('NFD'))).toBe(true);
	});

	test('a typed accented or base letter finds the plain text', () => {
		expect(finds('Đức', 'Duc')).toBe(true);
		expect(finds('nguyễn'.normalize('NFD'), 'Nguyen')).toBe(true);
		expect(finds('søren', 'Soren')).toBe(true);
	});

	test('matches inside words', () => {
		expect(finds('guye', 'Nguyễn')).toBe(true);
		expect(finds('uc', 'Đức')).toBe(true);
	});

	// Every letter of the two Latin ranges that is a base letter with marks.
	test('each marked letter of the Latin ranges matches its base letter', () => {
		const missed: string[] = [];
		for (const [from, to] of [
			[0x00c0, 0x024f],
			[0x1e00, 0x1eff],
		] as const) {
			for (let code = from; code <= to; code++) {
				const char = String.fromCodePoint(code);
				const base = char.normalize('NFD').replace(/\p{M}+/gu, '');
				if (base !== char && /^[a-z]$/i.test(base) && !finds(base, char))
					missed.push(char);
			}
		}
		expect(missed).toEqual([]);
	});

	test('a letter does not match another letter', () => {
		expect(finds('o', 'Đức')).toBe(false);
		expect(finds('dac', 'Đức')).toBe(false);
		expect(finds('a', 'Æ')).toBe(false);
		for (const stored of ['×', '÷']) expect(finds('x', stored)).toBe(false);
	});

	test('specials stay escaped beside folded letters', () => {
		expect(finds('duc.*', 'Đức anh')).toBe(false);
		expect(finds('(đ|x)', 'd')).toBe(false);
		expect(finds('(đ)', '(D)')).toBe(true);
	});

	test('a long word stays quick and within the server pattern limit', () => {
		const typed = `${'a'.repeat(200)}b`;
		expect(
			new TextEncoder().encode(foldedPattern(typed).source).length,
		).toBeLessThan(32_000);
		const started = performance.now();
		expect(finds(typed, `${'ả\u0301'.repeat(5_000)}c`)).toBe(false);
		expect(performance.now() - started).toBeLessThan(1_000);
	});
});
