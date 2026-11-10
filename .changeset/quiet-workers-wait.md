---
"@softistx/redis": patch
---

A queue worker started on a client that `openRedis` connects in the background now waits for the connection before its first command, instead of emitting an `ERR_REDIS_CONNECTION_CLOSED` error event at startup.
