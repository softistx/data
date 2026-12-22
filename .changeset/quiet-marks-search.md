---
"@softistx/mongo": patch
---

`searchFilter` in `raw` mode, and `foldedPattern`, now match text stored decomposed (NFD, as macOS file names often are) as well as composed (NFC) text: combining marks between two letters are skipped. There is nothing to change in an app; a workaround that normalised stored text for this can stay or go.
