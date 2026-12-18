---
'@softistx/mongo': minor
---

New subpath `@softistx/mongo/search`: a shared text-search helper that matches each typed word inside the stored words. `searchWords(text)` builds the folded words to store in a derived, indexed array; `searchFilter(typed, { field, maxWords, mode })` returns one `$all` of unanchored patterns (or an `$and` of regular expressions with `mode: 'text'` over a `searchText(...)` string), `{}` when nothing searchable was typed. Also `searchKey` (NFD, marks dropped, lower case, `œ`/`æ`/`ß` ligatures, spaces collapsed) and `escapeRegex`. See `docs/guide/text-search.md` for the index recipe and the migration from an anchored `^word` helper.
