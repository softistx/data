---
"@softistx/mongo": minor
---

Add `aggregateRead(pipeline, options?)` to the collection: a read-only aggregation that puts a `$match` on the live documents first (unless `withDeleted: true`), refuses `$out` and `$merge` at any depth (top level, `$facet` branches, `$lookup` and `$unionWith` sub-pipelines) with a new `WriteStageError` (`code: 'WRITE_STAGE'`, with `stage` and `path`), runs in the collection's session and returns `R[]` for the generic `R` you give. `AggregateReadOptions` and `WriteStageError` are exported.

Migration: an exhaustive `switch` on `DataErrorCode` must add `'WRITE_STAGE'`. Nothing else changes.

Fixes softistx/nxgt-data#452.
