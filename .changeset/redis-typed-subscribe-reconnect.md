---
'@softistx/redis': minor
---

Fix `subscribe` and `redis.channels.<key>.subscribe` no longer delivering after a Redis restart or an outage longer than Bun's reconnect budget. They now go through the shared, reconnecting subscriber behind `createRawSubscriber`: one connection per client, SUBSCRIBE again after a drop, each message decoded and checked with the channel's schema before the handler, decode errors and handler throws to `onError(error, raw)`.

New `SubscribeOptions`: `onConnectionError(error)` receives the shared connection's errors (default `console.error`), and `signal` bounds the wait for SUBSCRIBE and closes the subscription when aborted. `redis.close()` during a pending `channels.<key>.subscribe` rejects it with a `CLOSED` `RedisError`.

Behaviour changes:

- A boot that used to fail because Redis was down now resolves: `subscribe` resolves once SUBSCRIBE went through, or once Bun's reconnect budget is spent (about 10–30 s with the default `maxRetries`), then listens as soon as Redis is back. Pass `signal` to bound it.
- `publish`'s count drops: two subscriptions to one channel on one client share one connection and count once.
- Connection errors are reported through `onConnectionError`.
