---
'@softistx/redis': patch
---

Fix `subscribe` and `redis.channels.<key>.subscribe` no longer delivering after a Redis restart or an outage longer than Bun's reconnect budget. They now go through the shared, reconnecting subscriber behind `createRawSubscriber`: one connection per client, SUBSCRIBE again after a drop, the message decoded and checked with the channel's schema before the handler, decode errors and handler throws to `onError(error, raw)`. Signatures are unchanged. Behaviour changes: connection errors go to `console.error` (not to `onError`), `subscribe` waits for the connection while Redis is down instead of rejecting, and two subscriptions to one channel on one client count as one subscriber in `publish`'s result.
