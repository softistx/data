# Backing up and restoring

## The connection

```ts
interface PostgresConnection {
	host: string; // one host name or address; no socket path, no list
	port?: number; // 5432
	user: string;
	password: string;
	database: string;
	tls?: 'verify-full' | { ca: string } | false;
}
```

`tls` is `'verify-full'` by default: the certificate and the host name are
checked against the system's store (`/etc/ssl/certs/ca-certificates.crt`, or
`SSL_CERT_FILE`), by both Bun's client and the tools. `{ ca }` is the
absolute path of your own CA file. `false` turns TLS off.

The password reaches `pg_dump` and `pg_restore` in `PGPASSWORD`, never on a
command line. The tools get an environment of their own: none of the host's
`PG*` variables applies, and no `.pgpass` is read.

## Session settings

Settings of the database or of the role (`ALTER DATABASE … SET`,
`ALTER ROLE … SET`) do not reach a backup or a restore. Each session the
package opens sends these in its startup packet, which wins over both:

| setting | value |
| --- | --- |
| `search_path` | `pg_catalog` |
| `default_transaction_read_only` | `off` |
| `statement_timeout` | `0` |
| `lock_timeout` | `0` |
| `idle_in_transaction_session_timeout` | `0` |

From PostgreSQL 17 it also sets `transaction_timeout` to `0`, right after
connecting, since an older server refuses the name.

`pg_dump` and `pg_restore` set their own `search_path` and timeouts. The one
thing `pg_restore` leaves alone is `default_transaction_read_only`, so the
package passes it `PGOPTIONS=-c default_transaction_read_only=off`.

No limit of the server's therefore ends a long backup or restore: give the call
a `signal` to bound it, such as `AbortSignal.timeout(ms)`.

Connect to the server itself, not through a connection pooler. PgBouncer in its
default configuration refuses these startup parameters: see
[troubleshooting](../troubleshooting.md#query-a-query-failed-sqlstate-08p01-behind-a-connection-pooler).

## The account that backs up

It has to read the whole database, or `create` fails with `DENIED` before
anything is written. A superuser does. A limited one needs:

```sql
CREATE ROLE backup LOGIN PASSWORD '…' BYPASSRLS CREATEDB;
GRANT pg_read_all_data TO backup;
```

| Right | What it is for |
| --- | --- |
| `pg_read_all_data` | Tables, views, sequences and schemas. |
| `BYPASSRLS` | Only when a table has row-level security: `pg_read_all_data` does not pass a policy, and a filtered dump would be a silent partial one. |
| `CREATEDB` | Only to restore into a database that is not there yet. |
| `SELECT` on each large object | Only before PostgreSQL 19, when the database has large objects: `pg_read_all_data` covers them from 19 on. |

Before 19, grant the large objects (new ones need it too):

```sql
DO $$ DECLARE l oid; BEGIN
	FOR l IN SELECT oid FROM pg_largeobject_metadata LOOP
		EXECUTE format('GRANT SELECT ON LARGE OBJECT %s TO backup', l);
	END LOOP;
END $$;
```

## What a backup holds

Four entries, in this order: `database` (JSON: server major, encoding and
locale, extensions, row count of each table, what is not kept), `pre-data`,
`data` and `post-data` (`pg_dump --format=custom --compress=0`, one section
each). The repository compresses and encrypts them.

**Not kept**: roles and their memberships, ownership and grants, database
settings (`ALTER DATABASE … SET`), publications, subscriptions, security
labels and tablespaces. Restored objects belong to the restoring account, or
to [the role you name](#restoring-for-the-applications-own-role). Re-create
roles and grants from your own migrations.

The rows are those of one moment. Sequence values are not transactional in
PostgreSQL: a sequence may be ahead of the rows, never behind them.

The backup holds a transaction open for as long as it lasts, with an
`ACCESS SHARE` lock on every table: a schema change (`ALTER`, `DROP`,
`TRUNCATE`) waits until it ends.

## Restoring

`postgresTarget` takes a database that is **empty**, or not there yet
(`mustCreate: true` [takes only the second](scheduled-backups.md#requiring-a-new-database-from-postgrestarget)). An
absent one is created with the backed-up encoding and locale, which needs
`CREATEDB` and, on the server, that locale. An existing one must be owned by
the restoring account and have the same encoding.

Refused before anything is written: a missing `pg_restore`, a server older
than the backed-up one, a database that is not empty, an extension the server
lacks or the account may not create, a role a policy names that is not there,
event triggers without a superuser.

A target takes one restore. The two schema sections are staged in `tmpDir`
(the system's temporary folder), mode `0700`, and removed; rows go straight to
`pg_restore` and are never written to disk. A restore is not one transaction:
after a failure, drop the database and start again.

Then call `verify()`. It throws `INCOMPLETE` when an entry did not arrive and
`MISMATCH` when a table or the large objects do not count as backed up.

It reads every row, so it takes a signal: `target.verify({ signal })` ends in
`ABORTED`.

## Restoring for the application's own role

A restore keeps no ownership. When the restored database takes the place of
the original, name the role the application connects as:

```ts
const target = postgresTarget({
	connection, // the restoring account
	role: 'shop', // who owns what comes back
});
await backups.restore(id, target, { identities: [identity] });
await target.verify();
```

The database is created with `OWNER shop` (with `template` too), and
`pg_restore` runs with `--role=shop`: tables, views, sequences, functions,
types, schemas, large objects and trusted extensions belong to `shop`, which
reads and writes them as before. `verify()` counts as `shop` and lifts a
forced row-level security for the count, so no row is hidden from it.

The account needs `CREATEDB` and to be allowed to `SET ROLE shop`:

```sql
CREATE ROLE restorer LOGIN PASSWORD '…' CREATEDB;
GRANT shop TO restorer; -- from 16 on, WITH SET TRUE, the default
```

An account that may not is `DENIED`, and a role the server lacks is
`MISSING_ROLE`, both before the database is created. What the restore may
create is then what `shop` may: a superuser account does not lend `shop` its
rights, so an untrusted extension or an event trigger still needs a template
or a superuser role.

Restoring into a database that is already there does not change its owner:
it must let `shop` create objects in it (make `shop` its owner), or the
restore ends in `RESTORE_FAILED`.

A materialized view that reads a table with **forced** row-level security is
refreshed by the restore with row security off, which PostgreSQL refuses for a
role under a policy: `RESTORE_FAILED`, with or without `role`. The restoring
role (`shop` here, or the account) needs `BYPASSRLS` for the restore.

Without `role`, nothing changes: everything belongs to the account.

## Extensions and templates

An account that is not a superuser creates only the extensions PostgreSQL
marks trusted (`pg_trgm`, `citext`, `uuid-ossp`…). For the others, such as
PostGIS, have an administrator prepare a template once:

```sql
CREATE DATABASE gis_template;
\connect gis_template
CREATE EXTENSION postgis;
GRANT INSERT ON spatial_ref_sys TO restorer;
ALTER DATABASE gis_template IS_TEMPLATE true;
```

```ts
postgresTarget({ connection, template: 'gis_template' });
```

The grant is needed because `pg_dump` also writes the rows of an extension's
configuration tables (your own coordinate systems, in `spatial_ref_sys`), and
those tables belong to whoever created the extension. A restore that may not
write one fails with `DENIED` before the database is created.

The restore then leaves those extensions as they are. The database is created
from the template, so it has the template's encoding and locale. A template that
is not empty, or of another encoding, is refused (`NOT_EMPTY`, `ENCODING`)
before the database is created.

An extension the restore cannot have (missing from the server, installed in
another schema, or not the account's to create) fails with `EXTENSION`, and
`error.extensions` holds every such name, in the backup's order.

## Inspecting a database

`inspectServer(connection)` gives the server's major, version and the
account. `inspectDatabase(connection, { rows: false })` adds the locale,
extensions, schemas, tables (with exact rows unless `rows: false`), large
objects, and what the account can do: `canReadEverything`, `unreadable`,
`rowSecurity`, `unreadableLargeObjects`, `canCreateDatabases`, `ownerMember`.
Both only read, and report rather than refuse: build your own checks on them.
Both take a `signal` (`ABORTED`), and a database that is not there is
`NO_DATABASE`.

```ts
const found = await inspectDatabase(connection, { rows: false });
if (!found.account.canReadEverything) console.warn(found.account.rowSecurity);
```
