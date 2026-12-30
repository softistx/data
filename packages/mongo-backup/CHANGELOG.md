# @softistx/mongo-backup

## 0.8.4

### Patch Changes

- [#561](https://github.com/softistx/data/pull/561) [`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change.
- Updated dependencies [[`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d)]:
  - @softistx/backup@0.11.1

## 0.8.3

### Patch Changes

- [#550](https://github.com/softistx/data/pull/550) [`78155be`](https://github.com/softistx/data/commit/78155bee3fc786738c3edb34ebeff9876fe8b493) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A backup now keeps the BSON types of view, validator and index definitions, as it does for documents: an `int64` or a `double` in a view's pipeline, a validator or a `partialFilterExpression` is restored as such, not as an `int32`. The format is unchanged and older backups still restore; the types they lost stay lost, so take a new backup.

## 0.8.2

### Patch Changes

- Updated dependencies [[`36b318d`](https://github.com/softistx/data/commit/36b318d9dbaed6a51fd8b183981ebafea570b306), [`2838f63`](https://github.com/softistx/data/commit/2838f6330e06ff52754f72083e47edee8789051d)]:
  - @softistx/backup@0.11.0

## 0.8.1

### Patch Changes

- [#539](https://github.com/softistx/data/pull/539) [`5b15201`](https://github.com/softistx/data/commit/5b15201a5f710a170667dbb5d2b5c06df69c04b8) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Move to `age-encryption` `~0.4.0`. Backups written with 0.3 open unchanged, and
  0.3 opens the ones written now.
  
  **Breaking:** `bindBackup` now throws a `TypeError` when `recipients` mixes
  post-quantum (`age1pq1…`) and classic (`age1…`) public keys, which
  `age-encryption` refuses to encrypt to. Make every recipient hybrid, or none.
  
  `generateIdentity()` of `age-encryption` now gives a post-quantum key; use
  `generateX25519Identity()` for a classic one. `nxgt-mongo-backup keygen` still
  writes an X25519 identity.
- Updated dependencies [[`5b15201`](https://github.com/softistx/data/commit/5b15201a5f710a170667dbb5d2b5c06df69c04b8)]:
  - @softistx/backup@0.10.0

## 0.8.0

### Minor Changes

- [#535](https://github.com/softistx/data/pull/535) [`03a4408`](https://github.com/softistx/data/commit/03a4408664298816604bd7d78d7f1ad7fcb23f0e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `mongoSource` and `mongoTarget` honour the `signal` of `create` and `restore`, also while the server does not answer: cursors and sessions are closed, staging collections and staged files removed. That clean-up may still be running after the call has rejected, so keep the client open and the process alive for it. Needs the `@softistx/backup` release that adds the signal.

### Patch Changes

- Updated dependencies [[`03a4408`](https://github.com/softistx/data/commit/03a4408664298816604bd7d78d7f1ad7fcb23f0e)]:
  - @softistx/backup@0.9.0

## 0.7.0

### Minor Changes

- [#529](https://github.com/softistx/data/pull/529) [`4fd1890`](https://github.com/softistx/data/commit/4fd1890f33f5aa3a6b32d178443963526a3c03a1) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `s3Repository` works on a versioned bucket with Object Lock and credentials
  that cannot delete. `appendOnly: true` lets `create` run with no delete right
  (its lock is overwritten as expired when it may not be removed), and `prune`
  then only hides. With `history`, a bound backup lists what was removed or
  written over (`listHidden`) and writes it back (`unhide`), from whichever kept
  versions its manifest names. Where the store keeps several manifests that differ,
  signed or not, `unhide` chooses none (`AMBIGUOUS`): `manifests` does.
  
  `BoundBackup` gains two methods, `listHidden` and `unhide`: code that
  implements the type itself has to add them. `BackupError` gains the code
  `AMBIGUOUS`, `versions` and `overriddenLocks`. `Repository` gains the optional `appendOnly` and
  `history`. A `LOCKED` message now reads `another create, prune, hold or unhide
  has the lock`. Nothing else changes without the two options.
  
  Tried on MinIO; not confirmed on AWS S3 or Backblaze B2.
  
  `@softistx/mongo-backup` now asks for `@softistx/backup` 0.8 as its peer, and
  so takes a minor with it. Nothing in its own API changed.

### Patch Changes

- Updated dependencies [[`4fd1890`](https://github.com/softistx/data/commit/4fd1890f33f5aa3a6b32d178443963526a3c03a1)]:
  - @softistx/backup@0.8.0

## 0.6.0

### Minor Changes

- [#515](https://github.com/softistx/data/pull/515) [`042e6cf`](https://github.com/softistx/data/commit/042e6cff5c47591eefc4655c114f87ce22d7895e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Support the MongoDB Node driver 8: the `mongodb` peer is now `>=7.6.0 <9`.
  Driver 7 (from 7.6) keeps working.
  
  A GridFS bucket's `syncIndexes()` under a session now creates its indexes with
  `createIndexes`: with `createIndex`, driver 8 would have sent the session as
  part of the index.
  
  On driver 8, two things change for your own code: `createIndexes` sends every
  index option to the server, so a misspelt one in `defineCollection`'s
  `indexes`, ignored before, is now refused; and `bson` 7 values are rejected
  with `BSONVersionError`, so import `ObjectId` and the like from `mongodb`.

## 0.5.1

### Patch Changes

- [#481](https://github.com/softistx/data/pull/481) [`0b26c2e`](https://github.com/softistx/data/commit/0b26c2ebee1611b6d1691a663ff57bcca65acd19) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Docs: every `bunx` call of the `nxgt-mongo-backup` bin now names the package (`bunx --package @softistx/mongo-backup@^0.5 nxgt-mongo-backup keygen <path>`), with a warning that the bare bin name is not an npm package.

## 0.5.0

### Minor Changes

- [`769b7b2`](https://github.com/softistx/data/commit/769b7b2413daccdad35a94e08548212bc308b84a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Support MongoDB 9.0: the `mongodb` peer is now `>=7.6.0 <8` (the first driver that fully supports 9.0), and the specs run on 9.0.8. `sync` no longer sees an index the server reports with `collation: { locale: 'simple' }` as changed and rebuilt, and `onChange` resuming after an election (11602) is covered by a spec. Supported servers: 8.0, 8.3 and 9.0.
  
  `@softistx/mongo-backup` also copes with 9.0: an incremental backup no longer replays `temp` in a collection's creation (9.0 refuses it), and refuses a time-series collection by listing the collections, since 9.0 streams no event for its creation.

## 0.4.2

### Patch Changes

- [#470](https://github.com/softistx/data/pull/470) [`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Publish on npmjs with public access: no token or scope mapping is needed to install.
- Updated dependencies [[`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528)]:
  - @softistx/backup@0.7.2

## 0.4.1

### Patch Changes

- [#445](https://github.com/softistx/nxgt-data/pull/445) [`5a4bebb`](https://github.com/softistx/nxgt-data/commit/5a4bebb28fd1d746c6a07b43566a83ff4684b85f) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Published publicly on npmjs: every package is now public on the npm registry, so `bun add @softistx/<name>` needs no registry setting and no token. Each README install section says so. Each version is packed once and that tarball is what is published.
- Updated dependencies [[`5a4bebb`](https://github.com/softistx/nxgt-data/commit/5a4bebb28fd1d746c6a07b43566a83ff4684b85f)]:
  - @softistx/backup@0.7.1

## 0.4.0

### Minor Changes

- [#344](https://github.com/softistx/nxgt-data/pull/344) [`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The package moved from `@nxgt/mongo-backup` (npm) to `@softistx/mongo-backup` on GitHub Packages, private. Nothing in the API changed: replace `@nxgt/mongo-backup` with `@softistx/mongo-backup` in your imports and `package.json`, and add the `@softistx` scope to `bunfig.toml` with a token that has `read:packages`. `@nxgt/mongo-backup` gets no new version.

### Patch Changes

- Updated dependencies [[`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9)]:
  - @softistx/backup@0.7.0

## 0.3.3

### Patch Changes

- [#199](https://github.com/softistx/nxgt-data/pull/199) [`8a288ae`](https://github.com/softistx/nxgt-data/commit/8a288ae71d014c5637cf2ddb8a83053a8a3b6292) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Accept TypeScript 7 as a peer: the `typescript` peer range is now `^6.0.3 || ^7.0.0`.
- Updated dependencies [[`8a288ae`](https://github.com/softistx/nxgt-data/commit/8a288ae71d014c5637cf2ddb8a83053a8a3b6292)]:
  - @nxgt/backup@0.6.3

## 0.3.2

### Patch Changes

- [#197](https://github.com/softistx/nxgt-data/pull/197) [`0895cc1`](https://github.com/softistx/nxgt-data/commit/0895cc1735181ba6ee624534b052f794d801433a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The declaration files now import each other with a `.js` extension, so a project with `moduleResolution: "nodenext"` (or `node16`) sees every export. Before, a name re-exported through a relative module was missing there (TS2305), as `@nxgt/mongo`'s were.
- Updated dependencies [[`0895cc1`](https://github.com/softistx/nxgt-data/commit/0895cc1735181ba6ee624534b052f794d801433a)]:
  - @nxgt/backup@0.6.2

## 0.3.1

### Patch Changes

- [#168](https://github.com/softistx/nxgt-data/pull/168) [`8721915`](https://github.com/softistx/nxgt-data/commit/8721915eda66cac8455d0d14d5d6cc0a11ca2ee0) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `restoreCollections`, called directly, now names itself in what the restore into its scratch database refuses: a `mongoTarget:` message reaches you as `restoreCollections: …`, with the same class and code, the original as `cause` — as `mongoBackups`'s `run`, `restore` and `drill` already did.

## 0.3.0

### Minor Changes

- [#166](https://github.com/softistx/nxgt-data/pull/166) [`deb6356`](https://github.com/softistx/nxgt-data/commit/deb6356664ff5ba3521796c93f381d56c35c74dd) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `mongoBackups()` is the new entry point, with the decisions made for you:
  - one key file, written by `nxgt-mongo-backup keygen <path>` (or `generateKeyFile`), that holds the age identity and the signing key;
  - `run()`: a full backup a week and incrementals in between, a full one at once on `HISTORY_LOST`, each verified with the key, then the rotation;
  - `restore({ into, at?, collections?, as?, documents?, replace? })`: the whole database or part of it, the newest backup or the one at a given time; `replace` is for whole collections and is refused with `documents`, and an `into` that is not a `Db` or an invalid `at` date is refused;
  - `drill()`: a restore check that leaves nothing behind.
  
  The new error code `KEY_FILE` covers a key file that is not there (its `ENOENT` as the `cause`), one others than its owner can read or write, or one `keygen` did not write; no message quotes a key. `mongoBackups` refuses, when it is called and not after a backup is stored, a `keep` that names no valid rule, an empty or ambiguous repository list, a relative `tmpDir`, and a backup name `@nxgt/backup` would refuse — a database named `MyShop` needs `name: 'myshop'`. `age-encryption` is now a dependency. `mongoSource`, `mongoTarget` and `restoreCollections` remain for what `mongoBackups` does not do.

## 0.2.1

### Patch Changes

- [#164](https://github.com/softistx/nxgt-data/pull/164) [`f0ea6a0`](https://github.com/softistx/nxgt-data/commit/f0ea6a01446c4a2a436ee0f81e4a2fe76d0fc36d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Docs: a new guide, "Running it in production". It covers where each key lives, a scheduled job (a full backup weekly, incrementals in between, a full one on `HISTORY_LOST`, verify, rotation), the oplog and snapshot windows, alerting, restore drills, and what to run the day you need a backup back. It ships with the runnable example `examples/mongo-backup-job`.

## 0.2.0

### Minor Changes

- [#161](https://github.com/softistx/nxgt-data/pull/161) [`5a3f65b`](https://github.com/softistx/nxgt-data/commit/5a3f65b94439977a7c760b85ef4b186ce3c09e1d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `restoreCollections`: restore part of a backup, chain included. It restores some collections and views, under other names (`as`), whole or only the documents a filter takes (by `_id` or any query), merged into what is there with `existing: 'replace' | 'keep'`. The backup is rebuilt in a scratch database first, and that database is dropped afterwards. New error code `NOT_FOUND`.

### Patch Changes

- [#163](https://github.com/softistx/nxgt-data/pull/163) [`1c587cf`](https://github.com/softistx/nxgt-data/commit/1c587cf8d6d8091abc4fc0b675101683110f9da3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `mongoTarget({ replace: true })` now replaces a view standing where the backup holds a collection. The server renames over a collection but never over a view, so the restore used to reject with `EXISTS` and tell the caller to pass the `replace: true` they had already passed.

## 0.1.0

### Minor Changes

- [#158](https://github.com/softistx/nxgt-data/pull/158) [`af141a3`](https://github.com/softistx/nxgt-data/commit/af141a3f067efdbf1f222e8227b6a9f2b44c5d66) Thanks [@SteveGT96](https://github.com/SteveGT96)! - First release: MongoDB as a source and a target for `@nxgt/backup`.
  
  - `mongoSource({ db, collections })` reads a full backup in one snapshot session, so every collection is read at one cluster time. Collections, options and indexes are read before and after the snapshot is pinned and must agree, so the metadata is the snapshot's too (`CHANGING` if they never settle). Each collection becomes `metadata/<name>` (its options and indexes) and `documents/<name>` (concatenated BSON, as `mongodump` writes it, number kinds kept). Views keep their pipeline, and GridFS buckets are collections like any other.
  - An incremental or differential backup reads the change stream from where the backup it builds on stopped, into one `changes/<n>` entry: document writes, updates, deletes, collections created, modified, renamed or dropped, and indexes created or dropped. A chain follows the collections of its full backup and those created since; a change to `collections` takes effect at the next full backup.
  - `mongoTarget({ db, replace, tmpDir })` restores into the same database or another one. Each collection lands whole or not at all: it is built under a staging name and renamed into place once its entry has been checked to its end. A collection already there is refused with `EXISTS` unless `replace` is set. Changes are staged to a file and applied only once their entry has been checked.
  - Errors are `MongoBackupError` with a `code` (`SNAPSHOT_TOO_OLD`, `CHANGING`, `HISTORY_LOST`, `UNSUPPORTED`, `EXISTS`, `MALFORMED`), and their messages never quote a document, a name or a value.

### Patch Changes

- Updated dependencies [[`af141a3`](https://github.com/softistx/nxgt-data/commit/af141a3f067efdbf1f222e8227b6a9f2b44c5d66), [`33d6306`](https://github.com/softistx/nxgt-data/commit/33d63062dc350f3d724aca127e52c5c75f53280d)]:
  - @nxgt/backup@0.6.1
