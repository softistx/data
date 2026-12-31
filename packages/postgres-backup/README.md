# @softistx/postgres-backup

A PostgreSQL database as a source and as a target of
[`@softistx/backup`](https://www.npmjs.com/package/@softistx/backup), on
**Bun**: encrypted, signed, verifiable logical backups made with PostgreSQL's
own `pg_dump` and `pg_restore`, from one snapshot, with nothing on disk but
schema.

- **One moment**: the schema, the rows, the large objects and the row counts
  come from one `REPEATABLE READ` snapshot.
- **Checked before written**: a restore refuses a missing tool, an older
  server, a database that is not empty or a missing extension before it
  writes anything.
- **Never silently partial**: an account that cannot read everything is
  refused, and `verify()` counts the restored rows against the backup.
- **Quiet errors**: a typed code and an SQLSTATE; never a row, a password or
  what a tool printed.

PostgreSQL 15 to 19. One database per backup. No WAL, no point-in-time
recovery.

## Install

```sh
bun add @softistx/backup @softistx/postgres-backup
```

The machine also needs `pg_dump` and `pg_restore` of the server's major. On
Debian, from the [PostgreSQL apt repository](https://wiki.postgresql.org/wiki/Apt):
`apt-get install postgresql-client-18`. They are looked for in
`/usr/lib/postgresql/<major>/bin`; elsewhere, pass `toolsDirectory`.

## Use

```ts
import { bindBackup, defineBackup, localRepository } from '@softistx/backup';
import { postgresSource, postgresTarget } from '@softistx/postgres-backup';

const backups = bindBackup(defineBackup({ name: 'shop' }), {
	repositories: [localRepository({ path: '/mnt/backups' })],
	recipients: [process.env.BACKUP_RECIPIENT as string],
});

const connection = {
	host: 'db.internal',
	user: 'backup',
	password: process.env.PGPASSWORD as string,
	database: 'shop',
}; // TLS is verified against the system's store unless `tls` says otherwise

const made = await backups.create(postgresSource({ connection }));

const target = postgresTarget({
	connection: { ...connection, database: 'shop_restored' }, // created if absent
});
await backups.restore(made.id, target, { identities: [process.env.BACKUP_IDENTITY as string] });
await target.verify(); // every entry arrived, every table holds its rows
```

`verify()` is part of the restore: a restore that was cut short leaves a
database behind, and only a target that passed `verify()` is complete.

**Restoring runs code of the backed-up database** (its functions, in indexes,
materialized views and constraints) with the restoring account's rights. Do
not restore a backup you do not trust with a superuser.

## Traps

- A restore is complete only once `verify()` has passed; a failed one leaves a
  partial database behind.
- `pg_read_all_data` alone does not pass row-level security, nor read large
  objects before PostgreSQL 19: see
  [the account](docs/guide/backup-and-restore.md#the-account-that-backs-up).
- Roles, grants and database settings are not backed up.
- A backup holds `ACCESS SHARE` locks until it ends: schema changes wait.

## Docs

- [Backing up and restoring](docs/guide/backup-and-restore.md) — the account
  it needs, what is kept, templates and extensions, inspecting a database.
- [Troubleshooting](docs/troubleshooting.md) — every error code.
- [Roadmap](docs/roadmap.md)

## License

MIT
