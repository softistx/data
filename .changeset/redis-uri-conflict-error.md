---
'@softistx/redis': minor
---

`connectRedis` now rejects with a `RedisError` of code `URI_CONFLICT` (empty `key`, the URI never in the message) when a URI is already connected with other options, instead of a plain `TypeError`, so a caller can check `error instanceof RedisError && error.code === 'URI_CONFLICT'` rather than match the message. The message is unchanged.

Behaviour change: a catch that tests `instanceof TypeError` for this case no longer matches; test the code instead. Nothing else changes.
