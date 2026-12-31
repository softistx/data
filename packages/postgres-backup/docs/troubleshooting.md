# Troubleshooting

This package throws `PostgresBackupError`, told apart by its `code`, with
`sqlState` or `exitCode` when there is one. A wrong option is a plain
`TypeError`. `cause` holds the underlying system or network error when there
is one, never an error the server sent; it may name a path or an address, so
do not log it whole. No message holds a row, a password or what a tool printed; to
learn why a tool or a query failed, read the server's log at that time.

A failure in the repository, the keys or the altered bytes of a backup is
[`@softistx/backup`'s](https://github.com/softistx/data/blob/develop/packages/backup/docs/troubleshooting.md).

## `AUTH`: the server refused the login

SQLSTATE `28P01` or `28000`: user, password, or `pg_hba.conf`.

## `TLS`: the TLS connection could not be verified

The certificate is not signed by the store in use, or does not name the host
you connect to. Connect by a name the certificate holds, or give your CA:
`tls: { ca: '/etc/ssl/own-ca.crt' }`.

## `CONNECTION`: the server cannot be reached

Host, port or firewall. The error's `cause` says more.

## `QUERY`: a query failed (SQLSTATE 08P01), behind a connection pooler

The first call, such as `inspectServer: a query failed (SQLSTATE 08P01)`,
fails through PgBouncer in its default configuration: the sessions send
[startup parameters](guide/backup-and-restore.md#session-settings) it does not
accept, and its log names the one it refused. Connect to the server's own host
and port.

If the pooler is the only way in, use session mode and name the parameters in
`ignore_startup_parameters`:

```ini
ignore_startup_parameters = search_path,default_transaction_read_only,statement_timeout,lock_timeout,idle_in_transaction_session_timeout,options
```

The pooler then drops them, so the database's and the role's settings apply
again: a read-only default or a short timeout can fail a backup or a restore.

## `NO_DATABASE`: the database is not there

SQLSTATE `3D000`: the `database` of the connection, or the
`maintenanceDatabase`, does not exist on that server. Check the name, or create
it. Before 0.2.0 this was `QUERY`.

## `EXISTS`: the database is already there, and this restore has to create it

`restore({ into })`, or a target with `mustCreate: true`, was given a database
that exists. Nothing was written. Give a new name, or drop it first with
[`dropDatabase`](guide/scheduled-backups.md#the-database-helpers).

## `NOT_FOUND`: the repository holds no backup yet

Or `no backup was made at or before that time`: `drill` or `restore` found
nothing to restore. Call `run` first, give a later `at`, and check that
`repository` and `name` are the ones `run` uses. A backup signed with another
key file is not listed.

## `KEY_FILE`: there is no key file there; write one with nxgt-postgres-backup keygen

Also `others than its owner can read or write the key file; chmod 600 it`,
and `the key file is not one keygen wrote`. Use the file the backups were made
with: another one cannot read them.

## `UNSUPPORTED_VERSION`: PostgreSQL 14 is not supported; 15 to 19 are

Also: `the target is PostgreSQL 16, older than the backed-up 18`. Restore into
the same major or a newer one.

## `TOOL_MISSING`: pg_dump of PostgreSQL 18 is not at …

Install the client of that major, or say where it is:

```ts
postgresSource({ connection, toolsDirectory: (major) => `/opt/postgresql/${major}/bin` });
```

## `DENIED`: the account cannot read the whole database

See [the account it needs](guide/backup-and-restore.md#the-account-that-backs-up);
`inspectDatabase` lists what it cannot read. On a restore: the account may not
create the database, or the backup holds event triggers, which only a
superuser creates.

`the account may not write extension tables: spatial_ref_sys`: in the template,
`GRANT INSERT ON spatial_ref_sys TO` the restoring account
([templates](guide/backup-and-restore.md#extensions-and-templates)).

`the account may not act as the role "shop"`: with the `role` option, the
account has to be allowed to `SET ROLE` to it. `GRANT shop TO restorer;`, and
from PostgreSQL 16 on the grant needs its `SET` option:
`GRANT shop TO restorer WITH SET TRUE;`.

## `EXTENSION`: extensions the restore cannot have: …

The server lacks the extension (install its package), or the account may not
create it: [prepare a template](guide/backup-and-restore.md#extensions-and-templates).
The error's `extensions` lists their names.

## `MISSING_ROLE`: roles the row-level security policies name are not on the target

Roles are not backed up: create them first.

`the role to restore as, "shop", is not on the server`: the `role` option names
a role that does not exist there. Create it, or correct the name.

## `ENCODING`

The server cannot make a database with the backed-up encoding or locale, or
the existing one differs. Install the locale, or restore into a database
created with it. With `template`, a template of another encoding is refused
before the database is made: `the template "…" is LATIN1, the backed-up one UTF8`.

## `NOT_EMPTY`: the database to restore into is not empty

Give a new database name, or drop and recreate it.

`the template "…" is not empty`: a template holds extensions and grants, no
objects of its own. It is refused before the database is made.

## `MALFORMED`: an entry came out of order, twice, or after one that failed

A target takes one restore: make a new one. Also for a `database` entry this
version did not write.

## `DUMP_FAILED` / `RESTORE_FAILED`

`pg_dump` or `pg_restore` exited with `exitCode`. Its output is kept out of the
error because it can quote rows; the server's log has it. There is no
`sqlState`: the tools do not report one. A restore that failed leaves a partial
database: drop it.

A materialized view over a table with forced row-level security ends in
`RESTORE_FAILED`, with or without `role`, unless the restoring role has
`BYPASSRLS`: `ALTER ROLE shop BYPASSRLS;`, restore, then `ALTER ROLE shop
NOBYPASSRLS;`.

## `INCOMPLETE`: the restore is not complete: 2 of 4 entries

`verify()` was called after a restore that failed or was stopped.

## `MISMATCH`

A table or the large objects of the restored database do not count as the
backup's: something wrote to it, or the restore is not whole. Drop it and
restore again.

## `ABORTED`: the call was aborted

The `signal` was aborted: the tool was stopped, or the connection closed. The
server may finish the statement it was running before it notices.

## The backup blocks a migration

A backup holds `ACCESS SHARE` locks until it ends. Run schema changes outside
the backup window.
