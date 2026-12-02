---
'@softistx/mongo': minor
'@softistx/mongo-backup': minor
'@softistx/mongo-meilisearch': minor
---

Support MongoDB 9.0: the `mongodb` peer is now `>=7.6.0 <8` (the first driver that fully supports 9.0), and the specs run on 9.0.8. `sync` no longer sees an index the server reports with `collation: { locale: 'simple' }` as changed and rebuilt, and `onChange` resuming after an election (11602) is covered by a spec. Supported servers: 8.0, 8.3 and 9.0.

`@softistx/mongo-backup` also copes with 9.0: an incremental backup no longer replays `temp` in a collection's creation (9.0 refuses it), and refuses a time-series collection by listing the collections, since 9.0 streams no event for its creation.
