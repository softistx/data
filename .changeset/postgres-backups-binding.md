---
'@softistx/postgres-backup': minor
---

`postgresBackups`: the ready-made way to back up a database, with one key file (`nxgt-postgres-backup keygen`), `run` with rotation, `drill` into a throwaway database, `restore({ into })` a new database, and `list`.

`postgresTarget` takes a `role`: the database it creates and everything it restores belong to that role, for a restored database that replaces the original. An account that may not act as it is `DENIED` before anything is created. Without it, nothing changes.

Also: `databaseExists` and `dropDatabase`; `mustCreate` and `created` on `postgresTarget`; a `signal` on `inspectServer` and `inspectDatabase`; `cause` on errors from the system or the network; the codes `NO_DATABASE`, `EXISTS`, `NOT_FOUND` and `KEY_FILE`.

**One change of behaviour:** a connection to a database that is not there (SQLSTATE `3D000`) now fails with `NO_DATABASE`, not `QUERY`. Code that matched `QUERY` for it has to match `NO_DATABASE`.
