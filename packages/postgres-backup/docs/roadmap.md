# Roadmap

Where `@softistx/postgres-backup` is going. A direction, not a commitment: the
version an item shipped in is the only number on this page.

## Shipped

- **A database as a source and as a target** (0.1.0): one snapshot, schema,
  rows and large objects, PostgreSQL 15 to 19, restore into an empty or new
  database, `verify()`, and read-only inspection.

## Later

- **Scheduling, rotation and restore drills** in one call.
- **Some tables only**, when backing up or restoring.

## Not planned

- **Point-in-time recovery, WAL archiving and physical backups** — use a tool
  made for them.
- **Roles and grants** — they belong to the cluster and to your migrations.
