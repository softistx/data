---
'@softistx/mongo': minor
---

`searchKey` (and so `searchWords`, `searchText` and `searchFilter`) folds the letters Unicode does not decompose, as `raw` mode already did: `đ`/`ð` become `d`, `ø` `o`, `ł` `l`, `ħ` `h`, `ŧ` `t`, the dotless `ı` `i`, and `ƀ`, `ȼ`, `ǥ`, `ŀ`, `ŉ`, `ſ`, `ƶ` their base letter. `duc` now finds `Đức`.

**Migration: stored keys change.** Recompute every stored `searchWords`, `searchText` or `searchKey` value whose source text holds one of these letters. Until you do, a typed `đ` is folded to `d` and no longer matches an old stored `đ`. A unique index on such a key can refuse the recompute when two texts differed only by one of these letters. See "Recompute stored fields" in `docs/guide/text-search.md`.
