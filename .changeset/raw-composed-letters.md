---
"@softistx/mongo": patch
---

`searchFilter` in `raw` mode, and `foldedPattern`, find a text stored composed
(NFC) by its own spelling: Cyrillic `й` and `ё`, voiced kana, Hangul, Greek,
Devanagari vowel signs and the `ﬁ`, `ﬂ`, `ĳ` ligatures were missed. Accents
fold both ways in every script, so `и` now finds `й` and `е` finds `ё`, as
`words` and `text` modes already did. Only the pattern changes: no stored value
to rebuild.
