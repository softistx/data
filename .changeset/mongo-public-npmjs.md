---
"@softistx/mongo": patch
"@softistx/mongo-meilisearch": patch
---

`@softistx/mongo` and `@softistx/mongo-meilisearch` are now public on npmjs (`publishConfig` points at `https://registry.npmjs.org`, `access: public`). Install them with `bun add @softistx/mongo`; no registry setting or token is needed any more. The code and the API are unchanged. The previous versions (`@softistx/mongo` 0.30.0, `@softistx/mongo-meilisearch` 0.6.3) were never published to a registry, so this is the first npmjs release carrying the `UriConflictError` change.
