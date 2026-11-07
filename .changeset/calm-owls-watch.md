---
'@softistx/redis': patch
---

Split the background connect into a close watch and a connect retry, and take a close notice as an outage only when the client reports itself closed. No change for consumers.
