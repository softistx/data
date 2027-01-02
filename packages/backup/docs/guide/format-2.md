# Format 2

A format 2 incremental or differential backup names the older backups it still
reads from, its **holders**, instead of depending on a whole chain of parents.
`prune` can then remove every other backup, so a long run of daily
incrementals goes down to what the kept ones need.

Format 1 is the default, and everything about it is unchanged.

```ts
const backups = bindBackup(definition, {
  repositories: [repository],
  recipients: [recipient],
  format: 2,
});
```

## Before you turn it on

- **Every process that reads, writes or prunes the repository must be able to
  read format 2 first.** An earlier release lists such a backup as
  `unreadable`, refuses to restore it, builds no new backup on it, and its
  `prune` keeps it.
- **The first format 2 backup is a full one.** Each format builds only on
  backups of its own: an incremental with no format 2 backup to build on is
  `NOT_FOUND`.
- **Names must ascend.** The source must give entry names that are
  well-formed Unicode, in ascending order of their UTF-8 bytes. Otherwise
  `create` throws a `TypeError`. `directorySource` does.

## Holders

A backup's holders are the older backups its catalog points into. There are
100 at most by default (`maxHolders`, 1 to 1000). Past it, the entries of the
holders with the fewest bytes still in use are read from the source and stored
again. If one cannot be read, it keeps pointing to the copy already stored
only when its `fingerprint` is unchanged; otherwise `create` fails.

## What `prune` keeps

The backups the rules, the holds and the safety rules keep, and **the holders
of each of them**. Holders of holders are not followed: nothing of theirs is
read. So a backup kept only as a holder may lose holders of its own. `list`
then names them in `missingHolders`, `verify` and `restore` of it fail with
`INTEGRITY`, and no new backup builds on it. The backups that hold onto it
restore as before.

Where something cannot be told, `prune` removes less:

- A backup whose holder is missing or differs takes no good backup's place in
  the rules, and nothing more is removed because of it.
- A manifest that does not read keeps the parent and holders its bytes name.
  When they may not be all of it — a failed signature, another backup's
  bytes, no list of holders — **every older format 2 backup is kept**, with
  the reason `older than <id>, whose manifest does not say what it needs`.
  Delete or repair that backup to resume.
- A repository error other than a manifest that does not read makes `prune`
  reject, with nothing removed.

`maxTotalSize` drops the oldest backup whose removal lowers the total: a
backup another one reads from frees nothing by going.

## Light verify

```ts
await backups.verify(id, { depth: 'light', rotation: { slot: 3, of: 30 } });
```

It takes no key. It checks the signatures and the holders' manifests against
their pinned digests, lists each holder once for the size of its objects, and
reads only this backup's objects, every catalog, and the older objects whose
first 8 digest hex digits leave `slot` modulo `of`. It catches an object
deleted or truncated, an altered manifest, own objects or catalog altered at
the same size, and an older object altered at the same size once its slot
comes up. A listing is the store's claim: only reading proves the bytes.

A repository of your own without `listSized` has everything read.

## Layout and manifest

The layout and the object names are format 1's. The manifest is JSON on one
line followed by a newline, in this key order: `format` (`nxgt-backup/2`),
`backup`, `id`, `createdAt`, `kind`, `parent` (information only), `holders`
(`{ id, sha256 }`, the digest of that backup's `manifest.json`, ids
ascending), `recipients` (256 at most), `compression`, `catalog`, `objects`
(400,000 at most). An unknown field is refused.

## Catalog

Once decrypted and decompressed, `catalog.age` is JSON lines of 512 KiB at
most: a header (`format`, `backup`, `id`, `source`), one line per entry
(`name`, `object`, `member`, `in`, `size`, `sha256`, `fingerprint`,
`attributes`, `stale`), then a footer with the totals and the source's
`position`. `member` is for packed objects, which this version neither writes
nor reads.
