---
'@softistx/mongo': minor
---

`connectMongo` now rejects with a `UriConflictError` (`code: 'URI_CONFLICT'`, a `DataError`, exported from the root, the URI never in the message) when a URI is already connected with other options, instead of a plain `TypeError`, so a caller can check `error instanceof UriConflictError` or `error.code === 'URI_CONFLICT'` rather than match the message. It is a new class, not a `ConnectionError`, so the shutdown handler that tests `instanceof ConnectionError` does not catch it. The message is unchanged. Aligns with `@softistx/redis`, which does the same with `RedisError` `URI_CONFLICT`.

Migration: a catch that tests `instanceof TypeError` for this case no longer matches (the class extends `DataError`, not `TypeError`); test `UriConflictError` or the code instead. An exhaustive `switch` on `DataErrorCode` must add `'URI_CONFLICT'`. Nothing else changes.
