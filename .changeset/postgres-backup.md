---
'@softistx/postgres-backup': minor
---

New package: a PostgreSQL database (15 to 19) as a source and as a target of
`@softistx/backup`. One snapshot for schema, rows, large objects and counts;
restore into an empty or new database with `pg_restore`, `verify()` to count it
back, and read-only inspection of a server or a database.
