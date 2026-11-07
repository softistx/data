---
'@softistx/redis': minor
---

Keep retrying a connection that drops after it was established. The background connect of 0.15.0 retried only the first connection; one that dropped later was left to Bun's client, which gives up after `maxRetries` and then throws `RedisError` on every call until the process restarts. `openRedis` (for a client it connects in the background) and `connectInBackground` now start over, with the same backoff, each time Bun gives a connection up, so a Redis restarted for longer than `maxRetries` is reached again with no new `connect()` and no `maxRetries: 1_000_000`. `onDown` and `onUp` fire once per outage. `stop()`, `redis.close()` and `client.close()` end the retries; a handler already set on the client's `onclose` keeps being called. Non-breaking.
