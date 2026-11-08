---
'@softistx/redis': minor
---

Add `defineQuota` and `bindQuota`: a counter per key and calendar window (`'utc-day'` or a length in milliseconds) with a cap. `reserve` counts atomically and refuses without counting, `enforce` throws the new `GuardError` code `QUOTA_EXCEEDED`, `peek` reads, `release` gives units back to the window they were reserved in, `reset` empties the current one. The window comes from the Redis server's clock.
