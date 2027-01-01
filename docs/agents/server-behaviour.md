# Server behaviour measured

- **The migration lock is timed by the server (`$$NOW`)**, and two things
  mongod 8.2 refuses shaped how it is taken — both measured:
  - `$expr` in the filter of an **upsert** ("not allowed in the query
    predicate for an upsert"), so taking the lock is two atomic writes: an
    insert, then a take-over of a lapsed lock by an update filtered on
    `$expr`;
  - `$documents` on a **collection's** `aggregate` (it needs
    `{ aggregate: 1 }`), so the insert is `db.aggregate([{ $documents }, { $merge,
    whenMatched: 'fail' }])`, which answers 11000 when the lock exists.
  - `@softistx/mongo-meilisearch`'s lease on a sync name gets round the first
    one differently: its upsert filters on `_id` alone and puts the decision
    in a **pipeline update** (`$cond` on `$expiresAt <= $$NOW`), which the
    server accepts; two racing inserts answer 11000 to the loser.

- **Meilisearch answers `succeeded` to a settings update whatever it holds**:
  measured on v1.53.2 with an unknown ranking rule, an empty dictionary entry
  and a 600-character sortable attribute. A failed settings task therefore
  cannot be produced against a real server, so `syncIndex`'s `TASK_FAILED` and
  `index_already_exists` branches are covered by a scripted client in
  `sync-index.spec.ts`. Everything a server does reach is tested against the
  real one.
