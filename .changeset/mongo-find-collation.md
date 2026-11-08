---
'@softistx/mongo': minor
---

`findMany`, `findFirst`, `paginate` and `paginateByCursor` take an optional `collation` (the driver's `CollationOptions`), passed to the driver's find. The sort and every comparison of the filter, the keyset `$gt`/`$lt` of a cursor page included, use it, so `paginateByCursor({ orderBy: 'name', collation: { locale: 'en', strength: 2 } })` pages case-insensitively and an index declared with the same collation serves the query, without a collection-level collation.
