---
'@softistx/mongo': minor
'@softistx/mongo-backup': minor
'@softistx/mongo-meilisearch': minor
---

Support the MongoDB Node driver 8: the `mongodb` peer is now `>=7.6.0 <9`.
Driver 7 (from 7.6) keeps working.

A GridFS bucket's `syncIndexes()` under a session now creates its indexes with
`createIndexes`: with `createIndex`, driver 8 would have sent the session as
part of the index.

On driver 8, two things change for your own code: `createIndexes` sends every
index option to the server, so a misspelt one in `defineCollection`'s
`indexes`, ignored before, is now refused; and `bson` 7 values are rejected
with `BSONVersionError`, so import `ObjectId` and the like from `mongodb`.
