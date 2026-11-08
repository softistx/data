---
'@softistx/redis': minor
---

`startTestRedis` tries again with a new port when another process took the one it chose ("Port N already in use"), and `retryOnBusyPort` is exported from `@softistx/redis/testing` for any other in-memory server (a MongoDB, say). Any other error is still thrown at once.
