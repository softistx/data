---
'@softistx/redis': minor
---

`add` and `addMany` are bounded: after `enqueueTimeoutMs` (10 000 ms by default) with no answer from Redis they reject with a `QueueError` of code `ENQUEUE_TIMEOUT`, where they used to wait as long as the client did. Set it on the binding (`bindQueue(client, definition, { enqueueTimeoutMs })`, or `enqueueTimeoutMs` on a `defineRedis` instance, for its wired queues) or per call (`add(data, { enqueueTimeoutMs })`, `addMany(items, { enqueueTimeoutMs })`). The command was sent and may still run: retry with the same `id` or dedupe key.
