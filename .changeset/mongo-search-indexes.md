---
'@softistx/mongo': minor
---

Search and vector search. `defineCollection({ searchIndexes })` declares `search` and `vectorSearch` indexes (`autoEmbed` fields allowed); `sync` creates them, updates a changed definition in place with `updateSearchIndex`, rebuilds one whose type changed, and reports them as `SyncReport.searchIndexes`. A server without mongot is reported as `unavailable` and never fails a boot; `requireSearch: true` throws the new `SearchUnavailableError` (`code: 'SEARCH_UNAVAILABLE'`), which `aggregateRead` also raises when a search stage reaches such a server. `aggregateRead` accepts `$search`, `$vectorSearch`, `$scoreFusion` and `$rankFusion` as the first stage (the soft-delete `$match` follows it, and the fusion stages' sub-pipelines are checked for `$out` and `$merge`). New typed helpers: `withScore`, `scoreMeta` and `Scored`. New exports: `diffSearchIndexes`, `definitionCovers` and the search-index types.
