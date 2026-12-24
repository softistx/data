# Roadmap

Where `@softistx/mongo-backup` is going. A direction, not a commitment: the
version an item shipped in is the only number on this page.

## Later

- **Granular restore without the full rebuild** — restore a few collections
  by reading only their entries, where today `restoreCollections` rebuilds
  the whole backup, chain included, in a scratch database first.
- **`$lookup` references renamed in restored views** — a view restored
  beside collections restored under other names follows them in its
  `$lookup` and other pipeline stages too, where today only the collection
  it is defined on is renamed.
- **Time-series collections** — back up and restore a time-series collection
  with its options, where today it is refused with `UNSUPPORTED`.
- **Sharded clusters, tested** — the specs run against a replica set only:
  a backup tested across shards, and a restore that puts back how each
  collection is sharded.
- **Point-in-time restore inside an incremental** — stop applying an
  incremental's changes at a chosen moment, instead of only at the end of a
  backup.
- **Updates to dotted or numeric field names without post-images** — an
  update naming a field with a dot or a number in it carried in an
  incremental even when the collection does not keep post-images, where
  today it is refused with `UNSUPPORTED`.

## Not planned

- **Backing up `system.*` collections** — they belong to the server, not to
  the application: restoring them over another deployment's would corrupt
  it, so they are never read.
- **Users and roles** — they live in the `admin` database and belong to the
  deployment, not to the database being backed up; manage them with the
  server's own tools or your provisioning.

## Shipped

- **Stop a backup or a restore with an `AbortSignal`** — 0.8.0: `mongoSource`
  and `mongoTarget` honour it, even while the server does not answer —
  [aborting with a signal](guide/errors.md#aborting-with-a-signal).
- **Backups with the decisions made** — 0.3.0: `mongoBackups` takes a
  database, a repository and one key file (`nxgt-mongo-backup keygen`), and
  gives `run` — a full backup a week, incrementals in between, a full one
  at once when the oplog no longer reaches the last, each read back with
  the key, then the rotation — `restore` of the newest backup or the one at
  a time, whole or part of it, and `drill`.
- **Granular restore** — 0.2.0: `restoreCollections` restores some
  collections and views of a backup, chain included, under their own names
  or others, into the same database or another; each whole, or only the
  documents a filter takes (by `_id` or any query), merged into what is
  there with `existing: 'replace' | 'keep'`.
- **MongoDB as a source and a target for `@softistx/backup`** — 0.1.0, the first
  release: a full backup of every collection read at one cluster time, with
  each collection's options and indexes, its documents as BSON with no
  number changing kind, views with their pipeline, and GridFS buckets;
  incremental and differential backups read from the change stream —
  document writes, updates and deletes, and collections created, modified,
  renamed or dropped, indexes created or dropped, and a database dropped;
  a restore in which each collection lands whole or not at all, into the
  same database or another one, refusing a collection already there unless
  `replace` is set.

The full history is in [CHANGELOG.md](../CHANGELOG.md).
