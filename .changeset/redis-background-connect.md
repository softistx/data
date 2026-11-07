---
'@softistx/redis': minor
---

Retry the background connect until Redis answers. Bun's client never retries a first `connect()` that failed, so an application started before Redis (a host reboot) saw `RedisError` on every queue worker and rate-limit call until it restarted. `openRedis` now connects a handed-in `client` that is not connected yet, in the background, with a backoff (200 ms doubling to 5 s), and an instance's new `background: { onDown, onUp, backoff }` reports the down and up transitions once each. `redis.close()` stops the retries. New `connectInBackground(client, options)` for a client used without `openRedis`, and types `BackgroundConnectOptions` and `BackgroundConnection`. Non-breaking: a caller that still calls `client.connect()` itself is unaffected, a connected client is left alone, and `background` beside a `uri` is a `TypeError`.
