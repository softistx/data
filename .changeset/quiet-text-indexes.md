---
'@softistx/mongo': patch
---

`sync` no longer drops and rebuilds an unchanged text or `2dsphere` index on
every run. The server reads them back rewritten (`_fts` / `_ftsx` and
`weights` for a text index, plus the versions and language options it fills
in), and both sides are now compared in that form. A real change still rebuilds
the index. `normalizeIndex` returns a text index in the server's form.
