---
'@softistx/mongo': patch
---

`sync` no longer drops and rebuilds, on every run, an index that names no
collation on a collection with a default one: the server gives the index that
collation, and it is now compared with it. Changing such an index between
`collation: { locale: 'simple' }` and no collation is now seen as the change it
is. `indexMatches` and `diffIndexes` take the collection's default collation as
an optional third argument.
