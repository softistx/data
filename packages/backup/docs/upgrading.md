# Upgrading

What to change in your code when you move `@softistx/backup` from one minor to
the next. Each minor is a `0.x` release, so each can ask for something; the
[changelog](https://github.com/softistx/data/blob/develop/packages/backup/CHANGELOG.md)
has every change, and this page has only what you have to do.

## 0.11 → 0.12

Nothing to change to keep format 1. Before `format: 2`, upgrade every process
that reads, writes or prunes the repository — [format 2](guide/format-2.md).
`BackupInfo` gains `format` and `missingHolders`, and a repository may give
`listSized`.

## 0.7 → 0.8

Nothing to change for code that calls `bindBackup`, unless it reads an error's
message or implements `BoundBackup` itself.

- The `LOCKED` message now reads `another create, prune, hold or unhide has the
  lock`. Match on `error.code`, not on the text.
- `BoundBackup` has two more methods, `listHidden` and `unhide`: a
  hand-written implementation or test double has to add them.

```sh
bun add @softistx/backup@^0.8.0
```

For the new append-only mode, see
[repositories](guide/repositories.md#append-only-a-bucket-that-keeps-what-is-removed).

## 0.5 → 0.6

Code that makes full backups runs as before, and a full backup made by 0.6
still reads in 0.5. What can break is at compile time: `BackupInfo.kind` is
no longer only `'full'`, and the result types gain fields a hand-built one
needs. And one thing to do **before** using the new feature: move every
process that reads or prunes a repository to 0.6 before the first
incremental backup lands in it. 0.6.0 adds
[incremental and differential backups](guide/chains.md).

### Upgrade readers and pruners first

0.5 reads full manifests only. An incremental or differential one is, to
it, `the manifest is unreadable: its kind is not one this version reads`:
its `list` puts the backup in `unreadable`, its `verify` and `restore` fail
on it — and its `prune` never removes it, but **does not keep what it
builds on** either, since it cannot read the `parent`. A 0.5 `prune` can
remove the full backup a whole week of incrementals needs; each of them
then fails with
[a backup it builds on is missing](troubleshooting.md#restore-on-app-a-backup-it-builds-on-is-missing-repository-local).

In this order:

1. every host that runs `list`, `verify`, `restore` or `prune` on the
   repository — the restore drill, the monitoring, a second site's pruner;
2. the host that runs `create`;
3. then the first `create(source, { kind: 'incremental', identities })`.

```sh
bun add @softistx/backup@^0.6.0
```

The first incremental after a full backup made by 0.5 reads every entry —
0.5 recorded no fingerprints — and stores only those whose bytes changed;
from then on, `directorySource` skips the files that did not move, save
those changed within two seconds of the backup, which get no fingerprint.

### `BackupInfo.kind` is a union, and gains `parent`

```ts
type BackupKind = 'full' | 'incremental' | 'differential'; // exported

interface BackupInfo {
	kind: BackupKind;      // 0.5: 'full'
	parent: string | null; // new: the backup it builds on, null for a full one
	entries: number;       // the entries it stores itself: an incremental one points to the rest
	// id, createdAt, storedSize, held — unchanged
}
```

Code that took `kind` to be `'full'` — assigned it to a `'full'` variable,
or switched over it exhaustively — stops compiling; a `BackupInfo` built by
hand, in a spec, needs `parent`:

```ts
import type { BackupInfo } from '@softistx/backup';

const info: BackupInfo = {
	id: '20261003T221500123Z-9f3a61c0',
	createdAt: new Date('2026-10-03T22:15:00.123Z'),
	kind: 'full',
	parent: null, // 0.6.0
	entries: 3,
	storedSize: 4096,
	held: false,
};
```

A backup that restores on its own is `kind === 'full'`; the others need
their chain — [reading a chain back](guide/chains.md#reading-a-chain-back).

### `Created` and `Verified` gain fields

`Created` gains `kind`, `parent` and `reused` — `0` for a full backup — and
`Verified` gains `chain`, the backups it read, newest first: `[id]` for a
full one. A `Created` or `Verified` you build by hand needs them:

```ts
import type { Created, Verified } from '@softistx/backup';

const created: Created = {
	id: '20261003T221500123Z-9f3a61c0',
	createdAt: new Date(),
	kind: 'full',
	parent: null,
	entries: 3,
	reused: 0,
	size: 12,
	storedSize: 4096,
	signed: false,
	outcomes: [{ repository: 'local', stored: true }],
};

const verified: Verified = {
	id: created.id,
	repository: 'local',
	chain: [created.id],
	objects: 4,
	storedSize: 4096,
	decrypted: false,
	signatureChecked: false,
};
```

For an incremental, `Created.entries` and `size` count its whole view —
what a restore of it writes — while `list`'s `entries` counts the entries it
stores itself.

### Sources: `entries(since?)`, `fingerprint`, `position`

`BackupSource.entries` now takes an optional `since`, `SourceEntry` an
optional `fingerprint`, and `BackupSource` an optional `position()`. A
source written for 0.5 fits as it is, and backs up as before; in an
incremental, each of its entries is read and stored only if its bytes
changed. Give it fingerprints to skip the read —
[writing a source](guide/chains.md#writing-a-source-with-fingerprints-and-a-position).

`directorySource` now gives each file a fingerprint, and leaves out a file
removed between the listing and its turn, rather than failing on it.

### `create` can need a key

Only an incremental or differential one: `create(source, { kind,
identities })`. A host that makes them holds a secret key, where a full
backup needs only the public one —
[the trade-off](guide/chains.md#it-needs-a-key-where-backups-are-made).

### After changing `recipients`, a full backup first

An incremental refuses a parent encrypted to other recipients than the
binding's — `the backup it builds on is encrypted to other recipients; make
a full backup first` — so a key rotation is followed by one full backup —
[changing recipients](guide/chains.md#changing-recipients).

### `prune` keeps the parent of an unreadable backup

A backup whose manifest does not read was already never removed; 0.6 also
keeps the backup its raw manifest names as `parent`, with the reason
`parent of <id>`. A 0.6 `prune` can therefore keep a few more backups than
0.5 did, around a damaged or unsigned one.

## 0.4 → 0.5

One thing can break at run time: code that matches the `LOCKED` error by its
**message**. Two can break at compile time: a hand-built `BackupInfo` now
needs `held`, and a faked `BoundBackup` needs `prune`, `hold` and `unhold`.
0.5.0 adds rotation — `prune`, `hold` and `unhold` — and a backup made by
0.4 reads, lists and prunes as it is.

### The `LOCKED` message changed

`prune`, `hold` and `unhold` take the same lock as `create`, so the message
now names them:

```text
0.4: create on "uploads": another create or prune holds the lock (repository "nas")
0.5: create on "uploads": another create, prune or hold has the lock (repository "nas")
```

A test on `error.message` — `includes('holds the lock')` — stops matching.
Match on the code, which has not changed:

```ts
import { BackupError } from '@softistx/backup';

function isLocked(error: unknown): boolean {
	return error instanceof BackupError && error.code === 'LOCKED'; // not error.message
}
```

A `create` now also fails `LOCKED` in a repository while a `prune`, `hold`
or `unhold` holds its lock there — briefly, unless a prune has much to
remove.

### New: `prune`, `hold` and `unhold`

`BoundBackup` has three new methods, and the package exports their types —
`KeepPolicy`, `PruneOptions`, `Pruned`, `Decision`, `HoldOptions` and
`HoldResult`. `hold` and `unhold` act in every repository unless given
`from`. Nothing
is removed until you call `prune`; try the policy with `dryRun` first:

```ts
import { bindBackup, defineBackup, localRepository } from '@softistx/backup';

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [localRepository({ path: '/mnt/backups' })],
	recipients: [process.env.BACKUP_RECIPIENT as string],
});

const plan = await backups.prune({ keep: { last: 7, daily: 14, weekly: 8 }, dryRun: true }); // 0.5.0
for (const decision of plan.removed) console.log(decision.id, decision.reasons);
```

The first real `prune` also removes what failed runs left over the years —
backup ids with no manifest, older than a day — and lists them in
`incomplete`. A `BoundBackup` you fake in a spec needs the three methods —
[rotation](guide/rotation.md).

On S3, a host that prunes needs the four permissions a writer already has,
`s3:DeleteObject` among them; a dry run needs only `s3:GetObject` and
`s3:ListBucket`.

### `BackupInfo` gains `held`

Each backup `list` returns has a new `held: boolean` — whether it is under a
legal hold in that repository. A `BackupInfo` literal you build yourself, in
a spec, needs it. Backups made before 0.5 are not held.

### A repository gains `holds/`, and loses empty folders

`hold` writes `<backup>/holds/<id>.json` beside `<backup>/locks/`; a 0.4
reader ignores it, as it holds no manifest — [format](guide/format.md#holds).
Lock files keep the two operations 0.4 knows, `create` and `prune` — a
`hold` or `unhold` records `prune` — so a 0.4 `create` running beside 0.5
reads every lock, and lets a crashed one expire.

`localRepository`'s `delete` now removes each folder it leaves empty, up to
the repository's root, so a pruned backup leaves no folder behind; its `put`
makes its folder again if such a delete removed it meanwhile. A tool that
expected an emptied `<backup>/<id>/` or `<backup>/locks/` folder to stay —
a mount check on `/mnt/backups/uploads/locks`, say — must not.

A `Repository` you wrote yourself now has `delete` called by `prune` on
every key of each backup it removes, the manifest first; one that throws
rejects the prune. Removing empty folders, if your store has them, is up to
it — [the contract](guide/repositories.md#writing-a-repository).

## 0.3 → 0.4

Two things to change, at most: a `switch` on `BackupErrorCode` with an
exhaustive check, which needs the two new codes `LOCKED` and `LEASE_LOST`,
and anything that ran two `create`s of one definition at once on purpose.
0.4.0 adds a single-writer lock; a 0.3 backup reads as before, and readers
behave as before.

### Lock files appear in the repository

Every `create` now writes `<backup>/locks/<id>.json` in each repository at
its start, rewrites it while it runs, and deletes it when it ends. A 0.3
reader ignores the folder — it holds no manifest — and so does a tool that
looks for `*/manifest.json`. A `create` on S3 uses the permissions it already
had: `s3:PutObject`, `s3:GetObject`, `s3:ListBucket`, `s3:DeleteObject`.
A `Repository` you wrote yourself must show a key in `list` as soon as its
`put` resolves, and now has `delete` called —
[the contract](guide/repositories.md#writing-a-repository).

### An overlapping run now fails `LOCKED`, a lost lock `LEASE_LOST`

A `create` started while another of the same definition is still writing to
a repository used to run beside it; now it is refused there, with a
`BackupError` of the new code `LOCKED` in that repository's `outcomes`, and
`create` rejects with `PARTIAL` or `NOT_STORED` as for any other repository
that failed. A cron job slower than its interval now skips a run instead of
doubling up — [scheduling](guide/locking.md#scheduling).

A run that holds the lock and cannot renew it in time — the store out of
reach for a whole lease, the process paused longer than one — stops there
with the other new code, `LEASE_LOST`, in that repository's `outcomes`.
Unlike `LOCKED`, it is worth an alert —
[locking](guide/locking.md#when-it-refuses-and-when-its-lease-runs-out).

`BackupErrorCode` has both new members, so a `switch` with an exhaustive
check stops compiling until it has both cases:

```ts
import { BackupError } from '@softistx/backup';

function shouldAlert(error: unknown): boolean {
	if (!(error instanceof BackupError)) return false;
	switch (error.code) {
		case 'INTEGRITY':
		case 'DECRYPT':
		case 'NOT_FOUND':
		case 'SIGNATURE':
			return true;
		case 'PARTIAL':
		case 'NOT_STORED':
		case 'LOCKED': // 0.4.0: only ever in outcomes, never thrown by create itself
			return false;
		case 'LEASE_LOST': // 0.4.0: only ever in outcomes, too — but worth an alert there
			return true;
		default: {
			const unhandled: never = error.code;
			return unhandled;
		}
	}
}
```

A process that is killed mid-run leaves its lock behind: that repository
refuses the next `create` for up to two leases — 10 minutes by default —
then clears it on its own. To go sooner, or to clear a lock file that does
not parse, which never clears, delete it by hand —
[after a crash](guide/locking.md#after-a-crash).

### New: `lock: { lease }`

`bindBackup` takes `lock: { lease }`, in milliseconds: how long a lock lasts
unless renewed, 5 minutes by default, from 1 second to 1 day. Leave it out
unless a store drops for minutes at a time, or a spec wants a short one:

```ts
import { bindBackup, defineBackup, localRepository } from '@softistx/backup';

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [localRepository({ path: '/mnt/backups' })],
	recipients: [process.env.BACKUP_RECIPIENT as string],
	lock: { lease: 15 * 60 * 1000 }, // 0.4.0
});
```

### `list` no longer fails on a backup removed while it runs

A backup whose manifest is gone between `list`'s listing and its read of
that manifest — removed by hand, or by `prune` from 0.5 — is now left
out. Before, `list` rejected with `NOT_FOUND`. Nothing to change.

## 0.2 → 0.3

Nothing breaks: 0.3.0 adds a repository and renames nothing, and a 0.2
backup reads as before.

### New: `s3Repository`

`s3Repository` and its `S3RepositoryOptions` keep backups in an S3 bucket,
AWS or compatible, through your own Bun `S3Client` — beside a local folder
or instead of it. Adding one to a binding you already have is one line:

```ts
import { S3Client } from 'bun';
import { bindBackup, defineBackup, localRepository, s3Repository } from '@softistx/backup';

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [
		localRepository({ path: '/mnt/backups' }),
		s3Repository({ client: new S3Client({ bucket: 'backups' }), prefix: 'nightly' }), // 0.3.0
	],
	recipients: [process.env.BACKUP_RECIPIENT as string],
});
```

The backups already in the local folder stay there and read as before; the
bucket holds the ones made from now on. Before the first large backup, give
the bucket a lifecycle rule for abandoned multipart uploads —
[repositories](guide/repositories.md#abandoned-uploads-add-a-lifecycle-rule).

### An object is cut at its manifest's size

`verify` and `restore` now stop reading an object as soon as it runs past
the size its manifest gives, from any repository — yours included. Before,
the whole of what a repository sent was staged in `tmpDir`, then refused.
The error is the same, `INTEGRITY` with
`an object differs from its manifest`; only the bytes read before it, and
the room it takes in `tmpDir`, are smaller. Nothing to change.

## 0.1 → 0.2

Nothing breaks for callers: 0.2.0 adds signed manifests — the `signing` and
`trusted` options, `generateSigningKeys`, `Created.signed` and
`Verified.signatureChecked` — and renames nothing. Without `signing` or
`trusted`, every call behaves as in 0.1, and a 0.1 backup reads as before —
save one limit that is new in every mode, below. A literal of `Created` or
`Verified` you build yourself (a fake `BoundBackup` in a spec) needs the new
field. Then three things are worth doing.

### A manifest is now at most 64 MiB

0.2.0 reads no more than 64 MiB of a manifest — a repository is not trusted
with its size — and `create` refuses to write a larger one. That is about
half a million entries; a 0.1 backup with more is `INTEGRITY` to
`verify`/`restore` and `unreadable` to `list`, and a `create` that 0.1
finished now throws once its objects are stored. Split such a source into
several backups —
[the read](troubleshooting.md#verify-on-app-the-manifest-is-larger-than-64-mib-repository-local),
[the write](troubleshooting.md#create-on-app-the-manifest-would-be-larger-than-64-mib-split-the-source-into-several-backups).

### Handle the new `SIGNATURE` code

`BackupErrorCode` has a new member, `SIGNATURE`: a reader with `trusted`
keys found a manifest that is not signed, or not by one of them —
[signing](guide/signing.md#reading-list-verify-restore). A `switch` on
`error.code` gets a new case:

```ts
import { BackupError } from '@softistx/backup';

function shouldAlert(error: unknown): boolean {
	if (!(error instanceof BackupError)) return false;
	switch (error.code) {
		case 'INTEGRITY':
		case 'DECRYPT':
		case 'NOT_FOUND':
		case 'SIGNATURE': // 0.2.0: not written by a key you trust
			return true;
		case 'PARTIAL':
		case 'NOT_STORED':
		case 'LOCKED': // from 0.4.0 — see 0.3 → 0.4
			return false;
		case 'LEASE_LOST': // from 0.4.0 — see 0.3 → 0.4
			return true;
		default: {
			const unhandled: never = error.code;
			return unhandled;
		}
	}
}
```

A switch with an exhaustive check like the `default` above stops compiling
on 0.2.0 until it has the `SIGNATURE` case — which is what it is for. One
without it compiles, and sends `SIGNATURE` wherever its fall-through goes.

### Sign, and give every reader `trusted`

Signing is off unless you turn it on, and a 0.1-style reader — no
`trusted` — still verifies and restores a whole consistent backup written by
anyone who can write to the repository. Make a key pair once, give the
private key to the host that runs `create`, and the public key to every
other:

```ts
import { bindBackup, defineBackup, generateSigningKeys, localRepository } from '@softistx/backup';

const { privateKey, publicKey } = generateSigningKeys(); // once, then store both

const writer = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [localRepository({ path: '/mnt/backups' })],
	recipients: [process.env.BACKUP_RECIPIENT as string],
	signing: { key: privateKey }, // 0.2.0
});

const reader = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [localRepository({ path: '/mnt/backups' })],
	recipients: [process.env.BACKUP_RECIPIENT as string],
	trusted: [publicKey], // 0.2.0
});
```

[Signing](guide/signing.md) has the keys, `openssl`, and what each side
refuses.

### Backups made before signing was on

A reader with `trusted` keys refuses every backup without a signature, and
the backups made by 0.1 — or by 0.2 before `signing` was set — have none.
For that reader they leave `list`'s `backups` for its `unreadable`, and
`verify` and `restore` reject them with:

```text
restore on "uploads": the manifest is not signed (repository "local")
```

Nothing is signed after the fact. Pick one, per repository:

- **Keep a reader without `trusted`** — a separate `bindBackup` for restoring
  the old backups — until the last unsigned backup has expired, then drop
  it. That reader trusts whatever is in the repository, so use it only for
  ids made before the switch.
- **Re-make them**: run `create` with `signing` on, then remove the unsigned
  backups — by hand, or from 0.5 with `prune` on a binding **without**
  `trusted`: one with it sees them as `unreadable`, and never removes them.
  A new backup holds the source as it is now, so this gives up the old
  points in time.

The writer itself is a reader too: with `signing` alone, its `list` and
`verify` check its own public key, so the old ids land in its `unreadable`
as well.
