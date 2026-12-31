# @softistx/postgres-backup

PostgreSQL backups on **Bun**, built on
[`@softistx/backup`](https://www.npmjs.com/package/@softistx/backup):
encrypted, signed, verifiable logical backups made with PostgreSQL's own
`pg_dump` and `pg_restore`, from one snapshot, with nothing on disk but
schema.

```ts
import { postgresBackups } from '@softistx/postgres-backup';

const backups = postgresBackups({
	connection: {
		host: 'db.internal',
		user: 'backup',
		password: process.env.PGPASSWORD as string,
		database: 'shop',
	},
	repository: '/mnt/backups', // or S3 and other repositories
	keyFile: '/etc/backup/shop.key',
});

await backups.run(); // back up, read back, rotate
await backups.drill(); // restore into a throwaway database, count, drop it
await backups.restore({ into: 'shop_restored' }); // a new database, never yours
```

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

Write the key file once, and keep a copy of it away from the backups:

```sh
bunx --package @softistx/postgres-backup nxgt-postgres-backup keygen /etc/backup/shop.key
```

Then call `run` from your scheduler (cron, a queue, a job runner): the package
schedules nothing itself. The
[guide](docs/guide/scheduled-backups.md) has `run`, `drill`, `restore` and
`list` in full.

### Lower level

`postgresSource` and `postgresTarget` are a source and a target of
`@softistx/backup`, for what `postgresBackups` does not do:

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

## API

| Export | What it does |
| --- | --- |
| `postgresBackups({ connection, repository, keyFile, name?, keep?, template?, maintenanceDatabase?, toolsDirectory?, tmpDir? })` | `{ run, restore, drill, list, binding }` for one database |
| `generateKeyFile(path)`, `readKeyFile(path, where?)` | the key file; the bin `nxgt-postgres-backup keygen <path>` calls the first |
| `DEFAULT_KEEP` | what `run` keeps: `{ last: 24, daily: 14, weekly: 8, monthly: 12 }` |
| `postgresSource({ connection })` | a source of `@softistx/backup` |
| `postgresTarget({ connection, role?, template?, mustCreate?, maintenanceDatabase?, toolsDirectory?, tmpDir? })` | a target, with `verify()` and `created` |
| `inspectServer(connection, { signal? })`, `inspectDatabase(connection, { rows?, signal? })` | read-only inspection |
| `databaseExists(connection, database, { maintenanceDatabase?, signal? })` | whether a database is there |
| `dropDatabase(connection, database, { force?, maintenanceDatabase?, signal? })` | **destroys** a database |

## Traps

- `restore` leaves the database it created when it fails: drop it before
  trying the same name again.
- A process killed during a `drill` leaves its `nxgt_drill_…` database behind.
- Keep a copy of the key file elsewhere: without it no backup can be read.
- A restore is complete only once `verify()` has passed; a failed one leaves a
  partial database behind.
- `pg_read_all_data` alone does not pass row-level security, nor read large
  objects before PostgreSQL 19: see
  [the account](docs/guide/backup-and-restore.md#the-account-that-backs-up).
- Roles, grants and database settings are not backed up. Restored objects
  belong to the account, or to the `role` you pass to `postgresTarget`.
- A backup holds `ACCESS SHARE` locks until it ends: schema changes wait.
- The sessions set their own `search_path`, `default_transaction_read_only` and
  timeouts at startup, whatever the database or the role says. A connection
  pooler may refuse that: connect to the server itself. See
  [session settings](docs/guide/backup-and-restore.md#session-settings).

## Docs

- [Scheduled backups, drills and restores](docs/guide/scheduled-backups.md) —
  `postgresBackups`, the key file, the database helpers.
- [Backing up and restoring](docs/guide/backup-and-restore.md) — the account
  it needs, what is kept, templates and extensions, inspecting a database.
- [Troubleshooting](docs/troubleshooting.md) — every error code.
- [Roadmap](docs/roadmap.md)

## License

MIT
