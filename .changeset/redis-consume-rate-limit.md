---
"@softistx/redis": minor
---

Add `consumeRateLimit(client, { key, limit, per, burst?, cost?, timeoutMs?, name? })`, a rate limit consumed with its policy given per call, for a store whose limit comes with each call. It runs the same GCRA script as `bindRateLimit(…).consume` and answers the same `LimitResult`; `bindRateLimit` and it now share one implementation. The `CallLimit` type is exported.
