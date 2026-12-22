# Text search inside words

`@softistx/mongo/search` is a small, dependency-free helper for the search box
of a list: a person types a fragment, and every document with a word
**containing** that fragment comes back. Typing `artin` finds `Éloïse Martin`.
Accents, case and ligatures never matter, and the words are ANDed in any
order. It needs no search server: it is a plain MongoDB query.

```ts
import { searchFilter, searchWords } from '@softistx/mongo/search';
```

## The recipe: a derived field and its index

Store the folded words of the document in a derived array, and index it
(a multikey index):

```ts
import { defineCollection, getCollection, id } from '@softistx/mongo';
import { searchWords } from '@softistx/mongo/search';
import { z } from 'zod';

export const contacts = defineCollection({
	name: 'contacts',
	schema: z.object({
		_id: id(),
		name: z.string(),
		email: z.string().optional(),
		searchWords: z.array(z.string()).default([]),
	}),
	indexes: [{ key: { searchWords: 1 } }],
});

// keep the derived field in step on every write (see [Hooks](hooks.md))
const words = (v: { name: string; email?: string }) => searchWords(`${v.name} ${v.email ?? ''}`);
const collection = getCollection(db, contacts, {
	hooks: {
		beforeCreate: ({ values }) => ({ values: { ...values, searchWords: words(values) } }),
	},
});
```

An `update` that changes `name` or `email` sets `searchWords` too (a
`beforeUpdate` hook, or the caller's patch).

Query it with `searchFilter`, spread into any filter:

```ts
const found = await collection.findMany({ filter: { ...searchFilter(typed) } });
```

`searchFilter(typed)` is `{}` when nothing searchable was typed, so the same
code lists everything on an empty box.

| Typed | Finds `Éloïse Martin` (`eloise@example.org`) |
| --- | --- |
| `artin`, `MARTIN` | yes: inside a word, any case |
| `mar el`, `el mar` | yes: words in any order |
| `eloïse`, `eloise` | yes: accents folded on both sides |
| `0612`, `eloise@exam` | yes: a partial number or email (split into words) |
| `martin zzz` | no: every typed word must match |

## The functions

| Export | What it does |
| --- | --- |
| `searchKey(text)` | NFD, marks dropped, lower case, ligatures spelled out (`œ`→`oe`, `æ`→`ae`, `ß`→`ss`), spaces collapsed |
| `searchWords(text)` | the unique folded words, split on anything that is not a letter or a digit (`jean-pierre` is two words) |
| `escapeRegex(text)` | a literal text for a `RegExp` |
| `searchFilter(typed, { field = 'searchWords', maxWords = 4, mode = 'words' })` | one `$all` of unanchored patterns, one per typed word; the first `maxWords` words are kept; `mode: 'raw'` also takes an array of fields |
| `foldedPattern(word)` | an unanchored, case-insensitive `RegExp` for a field that keeps the text as typed: `e` also matches `é` and `ệ`, `c` matches `ç`, `d` matches `đ`, `и` matches `й`, `oe`/`ae`/`ss`/`ij`/`fi`/`fl` match `œ`/`æ`/`ß`/`ĳ`/`ﬁ`/`ﬂ`; NFC and NFD stored text both match |
| `searchText(...parts)` | one folded string from several parts (`null`, `undefined` and empty parts skipped) |

## One text field instead of an array

When the document keeps one folded string, store `searchText(name, email)`
and ask for `mode: 'text'`:

```ts
searchFilter(typed, { field: 'searchText', mode: 'text' });
// { $and: [{ searchText: /mar/ }, { searchText: /el/ }] }
```

## A field that keeps the text as typed

When a collection stores its text unfolded (accents and case kept) and a
derived field is not an option, use `mode: 'raw'`. Each typed word becomes a
`foldedPattern` and is matched against the field, or against any of several
fields; the words are ANDed:

```ts
searchFilter('eloise besancon', { field: ['name', 'city'], mode: 'raw' });
// { $and: [
//   { $or: [{ name: /[eèéê…]l…/i }, { city: /…/i }] },
//   { $or: [{ name: /…/i }, { city: /…/i }] },
// ] }
```

A typed word always finds a stored text that contains it, in any script,
whether the text is stored composed (NFC) or decomposed (NFD: `é` as `e`
followed by a combining accent, as macOS file names often are). You do not need
to normalise on write. Between two letters the pattern skips the diacritics
(U+0300 to U+036F), the Japanese voiced marks, and the marks typed at that
place, such as Devanagari vowel signs.

Accents fold both ways, as in `words` and `text` modes: a letter typed with or
without its accent finds both. It holds for every letter Unicode composes from
a base letter and marks:

| Typed | Also finds |
| --- | --- |
| `viet`, `nguyen` | `Việt`, `Nguyễn` |
| `иод`, `йод` | `Йод`, `иод` |
| `елка` | `Ёлка` |
| `αλφα` | `Άλφα` |
| `カイト` | `ガイド` |
| `하` | `한`, as in decomposed text |

So `и` finds `й` and `е` finds `ё`, although Russian counts `й` as its own
letter: `searchKey` already folds them, and the three modes agree. A search
returns a few more rows rather than missing one typed without the breve.
Hiragana and katakana stay distinct.

Only the first 256 letters of a typed word are matched, so that a pasted text
can not exceed the server's pattern limit.

Other marks are not skipped unless typed: a word typed without Arabic harakat
or Hebrew points does not find the pointed text in raw mode.

Raw mode also folds the letters with no decomposition (`đ`, `ð`, `ø`, `ł`,
`ħ`, `ŧ`, the dotless `ı`): `duc` finds `Đức`. `words` and `text` modes fold
with `searchKey`, which drops combining marks only, so there those letters stay
as they are (`duc` does not find `Đức`).

A raw query cannot use an index well (the patterns are unanchored and
case-insensitive, so MongoDB scans the documents or the whole index). It suits
small or tenant-scoped collections, with an indexed equality filter beside it
(a tenant, a status). Prefer the derived `searchWords` field when the
collection is large.

## Cost

An unanchored regular expression cannot walk an index's order: MongoDB scans
the index keys of the array (not the documents), which is cheap for a list of
thousands to hundreds of thousands of rows, and a full collection scan only
when the field is not indexed. Combine it with an equality filter that is
indexed (a tenant, a status) and the scan stays inside it. For millions of
rows, or ranking and typo tolerance, use a search engine
(`@softistx/mongo-meilisearch`) or `$search` ([Search](search.md)).

## Migrating from an anchored `^word` helper

An anchored helper builds `{ name: /^word/i }` or a `$all` of `^word`
patterns, so a fragment inside a word finds nothing.

1. Add the derived field and its index (above), and backfill it once with a
   [migration](migrations.md) that sets `searchWords: searchWords(...)`.
2. Replace the helper's call by `searchFilter(typed)`.
3. Delete the helper and its normalisation: `searchKey` is the same fold,
   plus ligatures.

Matching now also finds `Martin` for `artin`, so a list may return more rows
than before: that is the point.
