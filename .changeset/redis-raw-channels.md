---
'@softistx/redis': minor
---

Add dynamic raw channels: `createSubscriber(client, { onError? })` gives one shared subscriber connection for channel names known at runtime, with ref-counted SUBSCRIBE/UNSUBSCRIBE, a re-subscribe after a reconnect and connection errors reported to `onError`; `publishRaw(client, name, raw)` publishes a string as it is.
