# @softistx/postgres-backup

## 0.1.0

### Minor Changes

- [#567](https://github.com/softistx/data/pull/567) [`f29e802`](https://github.com/softistx/data/commit/f29e8028b12d90545a5e162a0104e3d747e1c89b) Thanks [@SteveGT96](https://github.com/SteveGT96)! - New package: a PostgreSQL database (15 to 19) as a source and as a target of
  `@softistx/backup`. One snapshot for schema, rows, large objects and counts;
  restore into an empty or new database with `pg_restore`, `verify()` to count it
  back, and read-only inspection of a server or a database.

### Patch Changes

- Updated dependencies [[`f29e802`](https://github.com/softistx/data/commit/f29e8028b12d90545a5e162a0104e3d747e1c89b)]:
  - @softistx/backup@0.11.2
