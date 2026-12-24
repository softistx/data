---
'@softistx/redis': patch
---

Queues: `keepCompleted` and `keepFailed` ages are now applied by every worker
claim, not only when another job settles the same way. On a quiet queue a
finished job past its age, payload included, is deleted within seconds while a
worker runs (at most 100 per set per claim). `localQueues` does the same. With
no worker running, nothing is trimmed. No option or behaviour of a call changes.
