---
'@softistx/postgres-backup': patch
---

Sessions no longer take `search_path`, `default_transaction_read_only` or the
timeouts from the database or the role. Each sends `search_path=pg_catalog`,
`default_transaction_read_only=off` and `statement_timeout`, `lock_timeout` and
`idle_in_transaction_session_timeout` at `0` in its startup packet, and sets
`transaction_timeout` to `0` from PostgreSQL 17. `pg_restore` also gets
`default_transaction_read_only=off`, which a read-only default used to fail.

A connection pooler may refuse these startup parameters (PgBouncer does by
default, SQLSTATE `08P01`): connect to the server itself. See
"Session settings" in the backup and restore guide.
