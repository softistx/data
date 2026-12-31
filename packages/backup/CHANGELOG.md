# @softistx/backup

## 0.11.2

### Patch Changes

- [#567](https://github.com/softistx/data/pull/567) [`f29e802`](https://github.com/softistx/data/commit/f29e8028b12d90545a5e162a0104e3d747e1c89b) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Docs: the PostgreSQL recipe and roadmap point to `@softistx/postgres-backup`.

## 0.11.1

### Patch Changes

- [#561](https://github.com/softistx/data/pull/561) [`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change.

## 0.11.0

### Minor Changes

- [#542](https://github.com/softistx/data/pull/542) [`36b318d`](https://github.com/softistx/data/commit/36b318d9dbaed6a51fd8b183981ebafea570b306) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `checkS3Bucket(target, { prefix, signal })` asks a bucket whether it is set up
  for append-only backups: write, read and list under the prefix, versioning,
  default Object Lock retention, and whether deleting a version is refused. Each
  point has a closed answer, and a wrong key, a missing bucket and an
  unreachable endpoint are told apart.

### Patch Changes

- [#547](https://github.com/softistx/data/pull/547) [`2838f63`](https://github.com/softistx/data/commit/2838f6330e06ff52754f72083e47edee8789051d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `s3Repository` and `checkS3Bucket` now send `Content-MD5` with every single
  `PUT`, which Amazon S3 and Backblaze B2 require on a bucket with a default
  Object Lock retention. A file over 64 MiB goes in parts even when `partSize`
  is larger than the file. A single `PUT` the store refuses now rejects with
  `s3 repository: a put was refused: <status> <code>`, the error still named
  `S3Error` with the store's code in `code`.

## 0.10.0

### Minor Changes

- [#539](https://github.com/softistx/data/pull/539) [`5b15201`](https://github.com/softistx/data/commit/5b15201a5f710a170667dbb5d2b5c06df69c04b8) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Move to `age-encryption` `~0.4.0`. Backups written with 0.3 open unchanged, and
  0.3 opens the ones written now.
  
  **Breaking:** `bindBackup` now throws a `TypeError` when `recipients` mixes
  post-quantum (`age1pq1…`) and classic (`age1…`) public keys, which
  `age-encryption` refuses to encrypt to. Make every recipient hybrid, or none.
  
  `generateIdentity()` of `age-encryption` now gives a post-quantum key; use
  `generateX25519Identity()` for a classic one. `nxgt-mongo-backup keygen` still
  writes an X25519 identity.

## 0.9.0

### Minor Changes

- [#535](https://github.com/softistx/data/pull/535) [`03a4408`](https://github.com/softistx/data/commit/03a4408664298816604bd7d78d7f1ad7fcb23f0e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `create`, `restore`, `verify` and `prune` take an `AbortSignal`. An abort ends the call with a `BackupError` of the new code `ABORTED`, the signal's reason as its `cause`, even while a source, a target or a repository does not answer. An aborted backup is normally not listed, but a whole, valid one may stay (a delete refused or failed, a lost lease): check `list()` for the error's `id`. A repository's lock is kept, not renewed, while a manifest put, its removal or a `prune` delete is unanswered. Sources, targets and `Repository.put` receive the signal (`SourceOptions`). Calls without a signal are unchanged.

## 0.8.0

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

## 0.7.2

### Patch Changes

- [#470](https://github.com/softistx/data/pull/470) [`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Publish on npmjs with public access: no token or scope mapping is needed to install.

## 0.7.1

### Patch Changes

- [#445](https://github.com/softistx/nxgt-data/pull/445) [`5a4bebb`](https://github.com/softistx/nxgt-data/commit/5a4bebb28fd1d746c6a07b43566a83ff4684b85f) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Published publicly on npmjs: every package is now public on the npm registry, so `bun add @softistx/<name>` needs no registry setting and no token. Each README install section says so. Each version is packed once and that tarball is what is published.

## 0.7.0

### Minor Changes

- [#344](https://github.com/softistx/nxgt-data/pull/344) [`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The package moved from `@nxgt/backup` (npm) to `@softistx/backup` on GitHub Packages, private. Nothing in the API changed: replace `@nxgt/backup` with `@softistx/backup` in your imports and `package.json`, and add the `@softistx` scope to `bunfig.toml` with a token that has `read:packages`. `@nxgt/backup` gets no new version.

## 0.6.4

### Patch Changes

- [#295](https://github.com/softistx/nxgt-data/pull/295) [`011a957`](https://github.com/softistx/nxgt-data/commit/011a9570959aaaba6fefae8e133b338b3bbd8d18) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Document that the lock serialises writers without deduplicating them: two `create` calls started together can both store a backup, one after the other, when the first one's lock lands only after the second finished. No two writers ever write at once; the specs now check that instead of "at most one stored".
  
  The earlier docs wording ("never both go on") implied the lock deduplicates runs started together; it now says they never write at once.

## 0.6.3

### Patch Changes

- [#199](https://github.com/softistx/nxgt-data/pull/199) [`8a288ae`](https://github.com/softistx/nxgt-data/commit/8a288ae71d014c5637cf2ddb8a83053a8a3b6292) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Accept TypeScript 7 as a peer: the `typescript` peer range is now `^6.0.3 || ^7.0.0`.

## 0.6.2

### Patch Changes

- [#197](https://github.com/softistx/nxgt-data/pull/197) [`0895cc1`](https://github.com/softistx/nxgt-data/commit/0895cc1735181ba6ee624534b052f794d801433a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The declaration files now import each other with a `.js` extension, so a project with `moduleResolution: "nodenext"` (or `node16`) sees every export. Before, a name re-exported through a relative module was missing there (TS2305), as `@nxgt/mongo`'s were.

## 0.6.1

### Patch Changes

- [#158](https://github.com/softistx/nxgt-data/pull/158) [`af141a3`](https://github.com/softistx/nxgt-data/commit/af141a3f067efdbf1f222e8227b6a9f2b44c5d66) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Docs: the MongoDB source and target have shipped, as the separate package `@nxgt/mongo-backup`. The README's 0.x note, the docs index and the roadmap now say so.

- [#160](https://github.com/softistx/nxgt-data/pull/160) [`33d6306`](https://github.com/softistx/nxgt-data/commit/33d63062dc350f3d724aca127e52c5c75f53280d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `localRepository`: a `put` racing a `delete` of its folder retries on `ENOENT` anywhere on the way, and up to five times. Before, it retried only when the folder was gone at the moment of the check, so a race lost while another `put` had made the folder again failed the write.

## 0.6.0

### Minor Changes

- [#156](https://github.com/softistx/nxgt-data/pull/156) [`9d7a5ba`](https://github.com/softistx/nxgt-data/commit/9d7a5baf1992c805bd410d5c031d34463c4b7bf4) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Incremental and differential backups: `create(source, { kind: 'incremental' | 'differential', identities })` builds on the newest backup (or the newest full one), stores only the entries that changed, and points to the rest where they are already stored — so `restore` and `verify` of any backup give its whole view, with no replay. A source can give each entry a `fingerprint` (the directory source gives size, times and inode) so an unchanged entry is not even read, and a `position` (a change stream's resume token) handed back as `since.position` to the next backup. A repository whose copy of the chain is not whole is left out; a base encrypted to other recipients is refused (make a full backup after changing recipients). The directory fingerprint is left out for a file changed within the last two seconds, so a coarse clock cannot hide a write. `Created`, `BackupInfo` and the manifest gain `kind` and `parent`; `Verified` gains `chain`. Prune keeps what a kept backup builds on, and now also the parent of a backup whose manifest it cannot read. **Upgrade every process that prunes before creating the first incremental**: a 0.5 prune cannot read an incremental manifest and would remove its base.

## 0.5.0

### Minor Changes

- [#154](https://github.com/softistx/nxgt-data/pull/154) [`0ec34cb`](https://github.com/softistx/nxgt-data/commit/0ec34cb8553e170aede3762ad9043f77e8fb9616) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Backup rotation: `prune({ keep, from, dryRun })` applies a retention policy to one repository under the lock — `last`, `hourly`, `daily`, `weekly`, `monthly`, `yearly`, `within` and `maxTotalSize` (never below the newest `last`, or the newest backup) — and removes the rest, with backups that never got a manifest once they are older than `incompleteAfter`. Every decision says which rules kept a backup or why it went; `dryRun` removes nothing. `hold(id)` puts a legal hold, in every repository that holds the backup, that `prune` always respects until `unhold(id)`, and `list` reports it. A kept backup keeps the backups it builds on. The `LOCKED` message now reads "another create, prune or hold has the lock". A local repository now removes the folders a delete leaves empty.

## 0.4.0

### Minor Changes

- [#152](https://github.com/softistx/nxgt-data/pull/152) [`3667c24`](https://github.com/softistx/nxgt-data/commit/3667c24a1150df83939e8fd89cba8dcda7d5b2e8) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A single-writer lock: `create` now takes a lock in every repository it writes to, renewed while it runs, so two runs of the same backup never write to one repository at once. A repository whose lock is held elsewhere fails with the new code `LOCKED`; one whose lease could not be renewed in time starts no further write there and fails with the new code `LEASE_LOST`. The other repositories go on. `bindBackup` takes `lock: { lease }` (5 minutes by default). `list` no longer fails when a backup disappears between its listing and its read.

## 0.3.0

### Minor Changes

- [#150](https://github.com/softistx/nxgt-data/pull/150) [`9dd96e7`](https://github.com/softistx/nxgt-data/commit/9dd96e757959d7cf3e61fa61ccec5b16b61dff06) Thanks [@SteveGT96](https://github.com/SteveGT96)! - An S3 repository: `s3Repository({ client, prefix, partSize })` keeps backups in any S3-compatible bucket through your own Bun `S3Client`, beside or instead of a local folder. Up to 64 MiB an object goes in one PUT, visible whole or not at all; a larger one is streamed from disk in parts. Every write reads the stored size back before it counts as done. Restores and verifies now stop reading an object as soon as it runs past the size its manifest gives, from any repository.

## 0.2.0

### Minor Changes

- [#148](https://github.com/softistx/nxgt-data/pull/148) [`79593ff`](https://github.com/softistx/nxgt-data/commit/79593ffa179f5ee32389c0a3bee973920b2a889a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Signed manifests. Pass `signing: { key }` (an Ed25519 private key, PEM) to `bindBackup`, and `create` signs each manifest's exact bytes into `manifest.sig`, put just before the manifest. Pass `trusted: [publicKey, …]` to readers — the public half of `signing.key` by default — and `list`, `verify` and `restore` refuse a manifest that none of them signed, with the new `BackupError` code `SIGNATURE`, before anything else is read. A backup written with the public age keys alone, by anyone who can write the repository, no longer restores. `generateSigningKeys()` makes a key pair; `Created.signed` and `Verified.signatureChecked` say what happened. Without `signing` or `trusted`, nothing changes, save one limit in every mode: a manifest is read no further than 64 MiB (about half a million entries), and `create` refuses to write a larger one.

## 0.1.0

### Minor Changes

- [#147](https://github.com/softistx/nxgt-data/pull/147) [`8081c94`](https://github.com/softistx/nxgt-data/commit/8081c945b2b8bd9206159b9e76a924654e86242a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A new package: encrypted, verifiable backups on Bun. `defineBackup` and `bindBackup` with `create`, `list`, `verify` and `restore`. Each entry is compressed with zstd, then encrypted with age to one or more recipients (X25519 or hybrid post-quantum). The encrypted catalog is written next, and the clear manifest last: it pins every object's size and SHA-256. A restore checks each object before decrypting a byte, and each entry's plain digest as it goes. It writes to several repositories at once, with a per-repository outcome; `localRepository`, `directorySource` and `directoryTarget` ship with it.
