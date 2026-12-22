---
'@softistx/mongo': patch
---

`foldedPattern` (and `searchFilter` in `raw` mode) now finds letters with stacked diacritics (`nguyen` finds `Nguyễn`, `viet` finds `Việt`) and letters with no decomposition (`duc` finds `Đức`, `soren` finds `Søren`, `lodz` finds `Łódź`), typed either way. The letter classes are read from Unicode data instead of a hand-written list.
