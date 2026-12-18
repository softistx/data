---
'@softistx/mongo': minor
---

`@softistx/mongo/search` gains `foldedPattern(word)`, an unanchored, case-insensitive `RegExp` where each base letter also matches its accented forms and `oe`/`ae`/`ss` match `œ`/`æ`/`ß`, and `searchFilter(typed, { field, mode: 'raw' })` for fields that keep the text as typed. `field` takes one field or an array; the typed words are ANDed and each may match any field. A raw query cannot use an index well: use it on small or tenant-scoped collections.
