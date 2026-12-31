# Scheduled backups, drills and restores

`postgresBackups` is the ready-made way: one key file, full backups read back
with the key, a rotation after each run, a drill, and a restore into a new
database. It backs up **one database**.

```ts
import { postgresBackups } from '@softistx/postgres-backup';

const backups = postgresBackups({
	connection: {
		host: 'db.internal',
		user: 'backup',
		password: process.env.PGPASSWORD as string,
		database: 'shop',
	},
	repository: '/mnt/backups',
	keyFile: '/etc/backup/shop.key',
});
```

The account is [the one that backs up](backup-and-restore.md#the-account-that-backs-up).
`restore` and `drill` also need it to have `CREATEDB` and the rights a
[restore](backup-and-restore.md#restoring) needs.

| Option | Default | |
| --- | --- | --- |
| `connection` | | The database backed up. |
| `repository` | | An absolute folder, or `@softistx/backup` repositories (`s3Repository`…), each under its own name. |
| `keyFile` | | An absolute path. |
| `name` | the database's name | The backup's name in the repository. Give one when the database's name is not a valid backup name. |
| `keep` | `DEFAULT_KEEP` | What `run` keeps, or `false` for everything. |
| `template` | | Create restored databases from [this template](backup-and-restore.md#extensions-and-templates). |
| `maintenanceDatabase` | `postgres` | Connected to in order to create and drop databases. |
| `toolsDirectory` | Debian's | Where `pg_dump` and `pg_restore` are. |
| `tmpDir` | the system's | Where what is staged goes; an absolute path. |

A wrong option is a `TypeError` when `postgresBackups` is called. The key file
is read at the first call that needs it, and again after a failed read.

## The key file

```sh
bunx --package @softistx/postgres-backup nxgt-postgres-backup keygen /etc/backup/shop.key
```

It holds the age identity that decrypts and the Ed25519 key that signs, is
created with mode `0600`, and is never written over. `readKeyFile` refuses one
that others than its owner can read or write. **Without it no backup can be
read**: keep a copy away from the backups.

## `run`

```ts
const report = await backups.run({ signal });
// { id, entries, storedSize, removed }
```

A full backup, then every entry read back and checked with the key, then the
rotation. `removed` lists the ids it deleted. Call it from your scheduler; the
package schedules nothing.

## `drill`

```ts
const report = await backups.drill();
// { id, tables, rows, largeObjects }
```

The newest backup is restored into a new database named `nxgt_drill_…`, each
table's rows and the large objects are compared with what was backed up
(`MISMATCH` otherwise), and the database is dropped, after a success and after
a failure or an abort. A drill drops only a database it created.

If the drop itself fails after a good restore, `drill` throws that error and
the database stays. A process that is killed leaves it too. Drop it with
`dropDatabase(connection, name, { force: true })`.

The drill needs as much room on the server as the database takes.

## `restore`

```ts
await backups.restore({ into: 'shop_restored' });
await backups.restore({ into: 'shop_tuesday', at: new Date('2030-01-08T00:00:00Z') });
await backups.restore({ into: { ...other, database: 'shop' }, at: id });
// { id, database, tables, rows, largeObjects }
```

`into` is a new database: a name on the same server with the same account, or
a whole connection to another server. A database that is already there, even
empty, is `EXISTS` and nothing is written. `at` is a backup's id, or a time:
the newest backup made at or before it. The restore is verified before the
call returns.

A restore that fails or is aborted **leaves the database it created**, partly
filled, so that you can look at it. Drop it before using the name again.

## `list` and `binding`

`list()` gives the backups the repository holds, oldest first. `binding()`
gives the `@softistx/backup` binding and the keys, for what this does not do,
such as verifying one backup or copying between repositories.

## The database helpers

```ts
import { databaseExists, dropDatabase } from '@softistx/postgres-backup';

if (await databaseExists(connection, 'shop_restored')) {
	await dropDatabase(connection, 'shop_restored');
}
```

Both connect to `maintenanceDatabase` (`postgres`), so the database in
`connection` does not have to exist.

**`dropDatabase` destroys the database and everything in it; nothing brings it
back.** It answers `true` when it dropped it and `false` when it was not
there. It refuses, with a `TypeError`, the database named in `connection`, the
maintenance database, `postgres`, `template0` and `template1`. The account
must own the database. A database with open sessions fails (`QUERY`, SQLSTATE
`55006`) unless you pass `force: true`. If you abort while the server is
dropping, ask `databaseExists` to know what happened.

## Requiring a new database from `postgresTarget`

```ts
const target = postgresTarget({ connection, mustCreate: true });
```

A database that is already there, even empty, is `EXISTS`. `target.created` is
`true` once the server has confirmed that this restore created the database:
drop it only then. The signal does not interrupt `CREATE DATABASE` itself, so
`created` is never left unknown.
