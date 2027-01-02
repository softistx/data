# Getting started

This page takes a folder through a first backup and back: describe it, bind
it to a repository and a public key, create, list, verify and restore — then
keep the repository tidy with `prune`.

```ts
import {
	bindBackup,
	defineBackup,
	directorySource,
	directoryTarget,
	localRepository,
} from '@softistx/backup';

const uploads = defineBackup({ name: 'uploads' });

const backups = bindBackup(uploads, {
	repositories: [localRepository({ path: '/mnt/backups' })],
	recipients: [process.env.BACKUP_RECIPIENT as string], // age1…
});

const created = await backups.create(directorySource({ path: '/srv/uploads' }));
const listing = await backups.list();
const verified = await backups.verify(created.id);
const restored = await backups.restore(
	created.id,
	directoryTarget({ path: '/srv/restore' }),
	{ identities: [process.env.BACKUP_IDENTITY as string] }, // AGE-SECRET-KEY-1…
);
```

You need a key pair first: [encryption](encryption.md#keys) shows how to make
one. The host that runs `create` needs only the public half — unless it
makes [incremental backups](#storing-only-what-changed), which read the
backup they build on.

## Describing a backup

`defineBackup` describes and touches nothing. It gives back a frozen object
you can export and share between the job that creates backups and the one
that restores them.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `name` | `string` | required | the first segment of every key it writes, `<name>/<id>/…`. 1 to 100 characters: lowercase ASCII letters, digits, `.`, `_` and `-`, starting with a letter or a digit, and never holding `.partial-` (the marker `localRepository` gives a file being written). Several definitions can share a repository |

```ts
interface BackupDefinition<Name extends string = string> {
	readonly name: Name;
}

function defineBackup<const Name extends string>(
	input: { name: Name },
): BackupDefinition<Name>;
```

A name that could not be a path segment throws a bare `TypeError` that gives
the rule, not the name:

```ts
defineBackup({ name: 'Uploads' });
// TypeError: defineBackup: the name must be 1 to 100 characters, lowercase letters, …
```

The name is kept as a literal type: `backups.definition.name` is `'uploads'`,
not `string`.

## Binding it

`bindBackup` attaches a definition to where it is kept and who can read it.
It does no I/O; what could never work is a bare `TypeError` here, at start-up,
rather than at the first backup.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `repositories` | `[Repository, ...Repository[]]` | required | where backups are kept: `localRepository`, `s3Repository`, or your own. `create` writes to every one; the other calls read from the first unless given `from`. Names must differ — [repositories](repositories.md) |
| `recipients` | `[string, ...string[]]` | required | the age public keys every backup is encrypted to: `age1…` or `age1pq1…`. Each is checked here — [encryption](encryption.md) |
| `tmpDir` | `string` | the system's temporary folder | an absolute path where each object is staged between the source and the repositories, and between a repository and a restore. One object at a time, removed as soon as it is done |
| `signing` | `{ key: string }` | none | an Ed25519 private key, PEM (PKCS#8). `create` signs every manifest with it. Only where backups are made — [signing](signing.md) |
| `trusted` | `[string, ...string[]]` | the public half of `signing.key`; none without `signing` | Ed25519 public keys, PEM (SPKI). `list`, `verify` and `restore` read only a manifest one of them signed. **Without `signing` or `trusted`, nothing is signed or checked** — [signing](signing.md) |
| `lock` | `{ lease?: number }` | `{ lease: 300000 }` | the single-writer lock every `create` takes in each repository. `lease`, in milliseconds, is how long a lock lasts unless renewed — every third of it while `create` runs — and how much longer another writer respects one past its end. A whole number from 1 second to 1 day — [locking](locking.md) |

```ts
interface BindBackupOptions {
	repositories: readonly [Repository, ...Repository[]];
	recipients: readonly [string, ...string[]];
	tmpDir?: string | undefined;
	signing?: { key: string } | undefined;
	trusted?: readonly [string, ...string[]] | undefined;
	lock?: { lease?: number | undefined } | undefined;
}

function bindBackup<Name extends string>(
	definition: BackupDefinition<Name>,
	options: BindBackupOptions,
): BoundBackup<Name>;

interface BoundBackup<Name extends string = string> {
	readonly definition: BackupDefinition<Name>;
	readonly repositories: readonly string[]; // their names, in the order given
	create(source: BackupSource, options?: CreateOptions): Promise<Created>; // full by default
	list(options?: ListOptions): Promise<Listing>;
	verify(id: string, options?: VerifyOptions): Promise<Verified>;
	restore(id: string, target: RestoreTarget, options: RestoreOptions): Promise<Restored>;
	prune(options: PruneOptions): Promise<Pruned>;
	hold(id: string, options?: HoldOptions): Promise<HoldResult>;   // every repository, or from
	unhold(id: string, options?: HoldOptions): Promise<HoldResult>;
}
```

**`tmpDir` needs room for the largest object** — the largest entry,
compressed and encrypted — and every call stages there: `create`, `verify`
and `restore`. Each call makes its own folder in it (`nxgt-backup-…`,
`nxgt-verify-…`, `nxgt-restore-…`) and removes it when it ends, failed or
not.

## Creating a backup

```ts
const created = await backups.create(directorySource({ path: '/srv/uploads' }));
```

`create` first takes a lock in every repository, so that no other `create`
of the definition writes there at the same time — one whose lock is held
elsewhere fails with `LOCKED` and the others go on — [locking](locking.md).
Then it reads every entry of the source in turn — never two at once, each
opened once — and for each one compresses it with zstd, encrypts it with age
to every recipient into `tmpDir`, measures it, and puts it into every
repository. Then it writes the catalog the same way, then — with `signing` —
the manifest's signature, and the manifest **last**. Nothing is held in memory past a chunk: measured on Bun 1.4.2,
64 MB went through age at a peak RSS of 88 MB.

```ts
interface Created {
	id: string;          // '20261003T221500123Z-9f3a61c0'
	createdAt: Date;     // when it started; the id is that time, in UTC
	kind: BackupKind;    // 'full', 'incremental' or 'differential'
	parent: string | null; // the backup it builds on: null for a full one
	entries: number;     // how many entries it holds: what the source gave
	reused: number;      // how many point to an older backup's object: 0 for a full one
	size: number;        // their bytes, as the source gave them
	storedSize: number;  // the bytes each repository holds for it, manifest apart
	signed: boolean;     // whether its manifest was signed: `signing` was given
	outcomes: RepositoryOutcome[]; // all { repository, stored: true } when it resolves
}
```

It resolves only when **every** repository holds the backup. Otherwise it
rejects with a `BackupError`: `PARTIAL` when some do, `NOT_STORED` when none
does, each with `outcomes` — where a repository whose lock was held is
`LOCKED`, and one whose lease ran out part-way `LEASE_LOST` —
[several repositories](repositories.md#several-repositories).

An error from the source itself — a folder that is not there, a stream that
fails — rejects `create` with that error, as it is. The objects stored before
it stay in the repository without a manifest: no call sees them, and
[`prune`](rotation.md#incomplete-backups) removes them once they are a day
old.

### Progress and stalls

`create(source, { onProgress })` is told how far it has got:

```ts
interface CreateProgress {
	read: number;     // bytes read from the source's entries, before compression
	uploaded: number; // bytes the repositories accepted, added over all of them
}
```

Both only grow. `read` ends at `Created.size` for a full backup. `uploaded`
counts what is stored, compressed and encrypted, and the manifest and its
signature, once per repository. An entry an incremental backup reads and finds
unchanged counts in `read` only. A repository that fails keeps what it had
counted.

It says something only when bytes move, so a stall limit is the longest silence
you accept before you abort `signal`. A healthy backup is silent:

| While | For as long as |
| --- | --- |
| one part of a multipart upload is sent (`s3Repository`, an object over 64 MiB) | `partSize` takes to send: 16 MiB at 100 KiB/s is under 3 minutes. The last, shorter part is counted when the object is stored |
| a single `PUT` is sent (up to 64 MiB) | 256 KiB takes to leave. It counts what the connection took, a little ahead of what the store received; then nothing until the store answers |
| `localRepository`, or a repository that reports nothing, stores an object | the whole object takes: it is counted at once |
| the source lists its entries or answers `position`, a lock is taken, an incremental reads the backup it builds on | that takes |

The callback may be called very often. An error it throws does not fail the
backup: it is a `process` warning, `NxgtBackupProgress`, once per call. After an
abort it is not called again.

The abort ends the call with `ABORTED`, leaves no listed backup (but for [one
aborted while the manifest is put](errors.md#an-aborted-backup-that-stays-listed))
and releases the lock, so the next backup runs. A single `PUT` is cancelled.
A multipart part already sent is not: Bun's writer has no abort, so that request
goes on until the store or Bun ends it, and what it then stores is deleted.

## Storing only what changed

Once a full backup is there, an **incremental** one stores only the entries
that changed since the newest backup, and points to the others; a
**differential** one, those that changed since the newest full backup.
Either needs a secret key, to read what that backup recorded:

```ts
const identities = [(await Bun.file('/etc/backup/identity.txt').text()).trim()];

const full = await backups.create(directorySource({ path: '/srv/uploads' }));
const next = await backups.create(directorySource({ path: '/srv/uploads' }), {
	kind: 'incremental', // or 'differential'
	identities,
});
// { kind: 'incremental', parent: full.id, entries: 1204, reused: 1187, … }
```

`directorySource` gives each file a fingerprint — its size, times and
inode — so a file that did not move is not even read. A restore or a verify
of `next` gives back the whole folder as it was, with no replay —
[chains](chains.md) has the schedule, the trade-offs and the traps.

## Listing

```ts
const { repository, backups: listed, unreadable } = await backups.list();
const fromNas = await backups.list({ from: 'nas' });
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `from` | `string` | the first repository | the repository to list, by name. A name `bindBackup` was not given rejects with a `TypeError` |

```ts
interface Listing {
	repository: string;
	backups: BackupInfo[]; // oldest first
	unreadable: string[];  // ids whose manifest is there but does not read, or is not signed by a trusted key
}

interface BackupInfo {
	id: string;
	createdAt: Date;
	kind: BackupKind;      // 'full', 'incremental' or 'differential'
	parent: string | null; // the backup it builds on: null for a full one
	entries: number;    // the entries it stores itself: an incremental one points to the rest
	storedSize: number; // the bytes the repository holds for it, manifest apart
	held: boolean;      // under a legal hold: prune never removes it
}
```

`list` reads the manifests alone, so it **needs no key**, and it takes no
lock: it runs while a `create` does. A backup removed between the listing
and the read of its manifest is left out, not an error. A backup whose
manifest was never written — one still being made, one that failed, or a
repository that `PARTIAL` left out — is not listed: it does not exist. An id
in `unreadable` has a manifest that is not one this package wrote, that
this version cannot read, or — with `trusted` keys — that none of them
signed; `verify` on it says why.

## Verifying

```ts
// Every object's size and SHA-256 against the manifest. No key.
await backups.verify(id);

// The same, then every entry decrypted, decompressed and checked against
// what the source gave.
await backups.verify(id, { identities: [process.env.BACKUP_IDENTITY as string] });
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `from` | `string` | the first repository | the repository to check, by name |
| `identities` | `string[]` | none | age secret keys. Without them, `verify` proves the repository holds exactly the bytes that were written. With them, it also opens the catalog and every entry, and checks each entry's size and SHA-256 as the source gave them |

```ts
interface Verified {
	id: string;
	repository: string;
	chain: string[];    // this backup, then each one it builds on, newest first: [id] for a full one
	objects: number;    // objects checked, the catalog included
	storedSize: number; // their encrypted bytes
	decrypted: boolean; // whether the entries were decrypted and checked too
	signatureChecked: boolean; // whether the manifest's signature was checked: trusted keys are set
}
```

`verify` reads the whole backup back — with the backups it builds on, for
an incremental or differential one — one object at a time through `tmpDir`,
and writes nowhere else. It rejects at the first problem:
`NOT_FOUND` with no manifest, `INTEGRITY` for one over 64 MiB, `SIGNATURE`
for a manifest no trusted key
signed, `INTEGRITY` for an object that differs or a manifest or catalog that
does not read, `DECRYPT` when no identity opens it —
[errors](errors.md).

Without a key, it can run where the backups are kept, as often as you like:
the secret key never has to go there.

## Restore

```ts
const restored = await backups.restore(
	id,
	directoryTarget({ path: '/srv/restore' }),
	{ identities: [process.env.BACKUP_IDENTITY as string] },
);
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `identities` | `string[]` | required | age secret keys; at least one must open the backup |
| `from` | `string` | the first repository | the repository to read from, by name |
| `only` | `string[]` or `(name: string) => boolean` | every entry | which entries to take back. A name in the list that the backup does not hold is `NOT_FOUND`, before anything is written |

```ts
await backups.restore(id, target, {
	identities: [identity],
	only: ['a.txt'],                                // these names
});
await backups.restore(id, target, {
	identities: [identity],
	only: (name) => name.startsWith('nested/'),     // or a test on each name
});
```

```ts
interface Restored {
	id: string;
	repository: string;
	entries: string[]; // the names written, in the backup's order
	size: number;      // their bytes, as the source gave them
}
```

With `trusted` keys, `restore` first checks the manifest's signature, and
refuses an unsigned or untrusted one with `SIGNATURE` before reading anything
else — [signing](signing.md). Then, for each entry, in the backup's order, it
copies its object to `tmpDir` — stopping as soon as it runs past the size
the manifest gives — checks its size and SHA-256 against the manifest
**before a byte of it is decrypted**, then streams it through age and zstd to the target,
checking the plain bytes against the catalog as they go. A damaged entry
fails its stream at the end with `INTEGRITY`, so a target that waits for the
end — `directoryTarget` does — lands nothing from it; then the restore
stops.

**What was written before the damaged entry stays written.** Restore into an
empty folder, check it, then move it into place:

```ts
import { rename, rm } from 'node:fs/promises';

const staging = '/srv/restore.incoming';
await rm(staging, { recursive: true, force: true });
await backups.restore(id, directoryTarget({ path: staging }), {
	identities: [process.env.BACKUP_IDENTITY as string],
});
await rename(staging, '/srv/restore'); // reached only when every entry checked out
```

## Keeping it tidy

Backups pile up until something removes them. `prune` keeps what a policy
names and removes the rest, in one repository; try it with `dryRun` first:

```ts
const policy = { last: 7, daily: 14, weekly: 8, monthly: 12 };

const plan = await backups.prune({ keep: policy, dryRun: true });
for (const decision of plan.removed) console.log('would remove', decision.id, decision.reasons);

const pruned = await backups.prune({ keep: policy });
// { repository: 'local', dryRun: false, kept: […], removed: […], incomplete: […], unreadable: [], overSize: false }
```

It needs no key, takes the repository's lock, and also removes what failed
runs left behind. `hold(id)` keeps one backup, in every repository, whatever
the policy says —
[rotation](rotation.md) has every rule, holds, and a policy per repository.

## A nightly job

A script for cron or a systemd timer: back up, verify what landed without a
key, prune each repository, and exit non-zero when anything is short, so the
scheduler reports it. A `PARTIAL` skips the prune: nothing is removed on a
night the backup did not land everywhere.

```ts
// backup.ts — bun run backup.ts
import {
	BackupError,
	bindBackup,
	defineBackup,
	directorySource,
	localRepository,
} from '@softistx/backup';

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [
		localRepository({ path: '/mnt/backups', name: 'disk' }),
		localRepository({ path: '/mnt/nas/backups', name: 'nas' }),
	],
	recipients: [process.env.BACKUP_RECIPIENT as string],
	tmpDir: '/var/tmp',
	signing: { key: await Bun.file('/etc/backup/signing.pem').text() }, // so each verify checks it too
});

try {
	const created = await backups.create(directorySource({ path: '/srv/uploads' }));
	for (const repository of backups.repositories) {
		await backups.verify(created.id, { from: repository });
	}
	console.log(`backup ${created.id}: ${created.entries} entries, ${created.storedSize} bytes`);
	for (const repository of backups.repositories) {
		await backups.prune({ from: repository, keep: { last: 7, daily: 14, weekly: 8, monthly: 12 } });
	}
} catch (error) {
	if (error instanceof BackupError && error.code === 'PARTIAL') {
		const failed = error.outcomes.filter((outcome) => !outcome.stored);
		console.error(error.message, failed.map((outcome) => outcome.repository));
		process.exit(2);
	}
	throw error;
}
```

A run started while the previous one is still writing fails `LOCKED` in
every repository and rejects with `NOT_STORED`;
[locking](locking.md#scheduling) has the variant that treats it as skipped.

## A restore drill in a spec

A backup nobody has restored is a hope. This spec, lifted from the
package's own, backs up a few entries into a throw-away folder and restores
them into memory, checking every byte — run it in CI with a key made for the
test.

```ts
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	type BackupSource,
	bindBackup,
	defineBackup,
	localRepository,
	type RestoreTarget,
} from '@softistx/backup';
import { generateX25519Identity, identityToRecipient } from 'age-encryption';

let root: string;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), 'backup-drill-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

function memorySource(entries: Record<string, string>): BackupSource {
	return {
		kind: 'memory',
		async *entries() {
			for (const [name, value] of Object.entries(entries)) {
				yield { name, open: () => new Response(value).body as ReadableStream<Uint8Array> };
			}
		},
	};
}

function memoryTarget(): RestoreTarget & { written: Map<string, string> } {
	const written = new Map<string, string>();
	return {
		written,
		async write(name, stream) {
			written.set(name, await new Response(stream).text());
		},
	};
}

test('a backup comes back byte for byte', async () => {
	const identity = await generateX25519Identity();
	const backups = bindBackup(defineBackup({ name: 'drill' }), {
		repositories: [localRepository({ path: join(root, 'repo') })],
		recipients: [await identityToRecipient(identity)],
		tmpDir: root,
	});
	const files = { 'a.txt': 'alpha', 'nested/b.txt': 'beta', empty: '' };

	const created = await backups.create(memorySource(files));
	expect(created.entries).toBe(3);
	expect((await backups.verify(created.id, { identities: [identity] })).decrypted).toBe(true);

	const target = memoryTarget();
	const restored = await backups.restore(created.id, target, { identities: [identity] });
	expect(restored.entries).toEqual(['a.txt', 'nested/b.txt', 'empty']);
	expect(Object.fromEntries(target.written)).toEqual(files);
});
```

`age-encryption` is installed with this package; import it directly only
after `bun add -d age-encryption`, so your project names it.

Next: [the format](format.md) of what landed, or
[where else it can land](repositories.md) — an S3 bucket among them.
