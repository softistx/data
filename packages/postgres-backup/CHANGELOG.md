# @softistx/postgres-backup

## 0.2.1

### Patch Changes

- [#573](https://github.com/softistx/data/pull/573) [`a23882a`](https://github.com/softistx/data/commit/a23882af08a4d54617e64db6612e0e0a0310dfe5) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Sessions no longer take `search_path`, `default_transaction_read_only` or the
  timeouts from the database or the role. Each sends `search_path=pg_catalog`,
  `default_transaction_read_only=off` and `statement_timeout`, `lock_timeout` and
  `idle_in_transaction_session_timeout` at `0` in its startup packet, and sets
  `transaction_timeout` to `0` from PostgreSQL 17. `pg_restore` also gets
  `default_transaction_read_only=off`, which a read-only default used to fail.
  
  A connection pooler may refuse these startup parameters (PgBouncer does by
  default, SQLSTATE `08P01`): connect to the server itself. See
  "Session settings" in the backup and restore guide.

## 0.2.0

### Minor Changes

- [#570](https://github.com/softistx/data/pull/570) [`e6e44dc`](https://github.com/softistx/data/commit/e6e44dc7db114fca8432746e94e525d748649186) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `postgresBackups`: the ready-made way to back up a database, with one key file (`nxgt-postgres-backup keygen`), `run` with rotation, `drill` into a throwaway database, `restore({ into })` a new database, and `list`.
  
  `postgresTarget` takes a `role`: the database it creates and everything it restores belong to that role, for a restored database that replaces the original. An account that may not act as it is `DENIED` before anything is created. Without it, nothing changes.
  
  Also: `databaseExists` and `dropDatabase`; `mustCreate` and `created` on `postgresTarget`; a `signal` on `inspectServer` and `inspectDatabase`; `cause` on errors from the system or the network; the codes `NO_DATABASE`, `EXISTS`, `NOT_FOUND` and `KEY_FILE`.
  
  **One change of behaviour:** a connection to a database that is not there (SQLSTATE `3D000`) now fails with `NO_DATABASE`, not `QUERY`. Code that matched `QUERY` for it has to match `NO_DATABASE`.

## 0.1.0

### Minor Changes

- [#567](https://github.com/softistx/data/pull/567) [`f29e802`](https://github.com/softistx/data/commit/f29e8028b12d90545a5e162a0104e3d747e1c89b) Thanks [@SteveGT96](https://github.com/SteveGT96)! - New package: a PostgreSQL database (15 to 19) as a source and as a target of
  `@softistx/backup`. One snapshot for schema, rows, large objects and counts;
  restore into an empty or new database with `pg_restore`, `verify()` to count it
  back, and read-only inspection of a server or a database.

### Patch Changes

- Updated dependencies [[`f29e802`](https://github.com/softistx/data/commit/f29e8028b12d90545a5e162a0104e3d747e1c89b)]:
  - @softistx/backup@0.11.2
