---
'@softistx/redis': minor
---

Add dynamic raw channels: `createRawSubscriber(client, { onError? })` gives one shared subscriber connection for channel names known at runtime, with ref-counted SUBSCRIBE/UNSUBSCRIBE, async handlers, `{ signal }`, subscribing again after a reconnect or an outage longer than Bun's retries, and connection errors reported to `onError(error, { channel?, raw? })`; `publishRaw(client, name, raw)` publishes a string as it is. A closed subscriber refuses `subscribe()` with the new `RedisError` code `CLOSED`.
