---
'@softistx/backup': minor
'@softistx/mongo-backup': patch
---

Move to `age-encryption` `~0.4.0`. Backups written with 0.3 open unchanged, and
0.3 opens the ones written now.

**Breaking:** `bindBackup` now throws a `TypeError` when `recipients` mixes
post-quantum (`age1pq1…`) and classic (`age1…`) public keys, which
`age-encryption` refuses to encrypt to. Make every recipient hybrid, or none.

`generateIdentity()` of `age-encryption` now gives a post-quantum key; use
`generateX25519Identity()` for a classic one. `nxgt-mongo-backup keygen` still
writes an X25519 identity.
