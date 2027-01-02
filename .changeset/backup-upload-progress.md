---
'@softistx/backup': minor
---

`create` takes `onProgress`, told the bytes read from the source and the bytes the repositories accepted, so a stalled backup can be told from a slow one and aborted with `signal`. A `Repository` of your own may report through the new `put` option `onProgress`; one that does not is counted once `put` resolves.
