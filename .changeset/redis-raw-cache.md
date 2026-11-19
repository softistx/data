---
'@softistx/redis': minor
---

Add a raw string cache: `defineRawCache({ name })` and `bindRawCache(client, definition)` give `get` (the string, or `undefined`), `set(key, value, { ttlMs })` (`PX` when `ttlMs` is given, no expiry otherwise) and `delete`, under `<name>:<key>`. No schema and no JSON, so a plain string written by another writer reads as itself.
