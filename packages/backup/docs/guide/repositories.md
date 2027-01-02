# Repositories

This page covers where backups are kept: the two repositories that ship —
a local folder and an S3 bucket — writing to several at once, and the
`Repository` contract for writing your own.

```ts
import { bindBackup, defineBackup, directorySource, localRepository } from '@softistx/backup';

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [
		localRepository({ path: '/mnt/backups', name: 'disk' }),
		localRepository({ path: '/mnt/nas/backups', name: 'nas' }),
	],
	recipients: [process.env.BACKUP_RECIPIENT as string],
});

const created = await backups.create(directorySource({ path: '/srv/uploads' }));
// created.outcomes: [{ repository: 'disk', stored: true }, { repository: 'nas', stored: true }]
```

## `localRepository`

A repository in a local folder — a disk, a mounted volume, a network share.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `path` | `string` | required | the folder backups are kept in, as an absolute path. Created on the first write |
| `name` | `string` | `'local'` | how it is named in `outcomes`, in errors, and in `from`. Two repositories bound together need different names |

```ts
interface LocalRepositoryOptions {
	path: string;
	name?: string | undefined;
}

function localRepository(options: LocalRepositoryOptions): Repository;
```

```ts
localRepository({ path: 'backups' });
// TypeError: localRepository: path must be an absolute path
```

Use `import.meta.dir` or `path.resolve` to build one from a relative path.

### How it writes

Each `put` is crash-safe:

1. copies the staged file to `<key>.partial-<random>` beside its place;
2. syncs that file to disk;
3. renames it into place;
4. syncs the folder, so the rename itself survives a power cut.

A crash leaves the old bytes or the new ones, never part of them, and a
failed `put` removes its partial file.

A `delete` removes the file, then each folder it leaves empty, up to the
repository's root — never the root itself — so a backup `prune` removed
leaves no folder behind. A `put` whose folder such a delete removed under
it — or a folder on the way to it — makes the folder again and retries, up
to five times, even when another `put` has made it again meanwhile. A file whose name holds `.partial-` is
never listed nor read, which is why `defineBackup` refuses a name holding
`.partial-`.

A key that is absolute, holds `..`, `.`, an empty segment or `.partial-`, or
has a segment with a character outside `A–Z a–z 0–9 . _ -` is refused with a
`TypeError`. `list` walks one folder at a time and never follows a symbolic
link; each folder `put` has to create is synced in its parent, so a crash
cannot take back the folder of a write that resolved. Keys are built by this package, so you see
it only if you call the repository yourself. Listing a folder that does not
exist yet gives nothing, not an error.

On a network share, the syncs are only as good as the share's own: a mount
that acknowledges a write before it is stored makes no promise this package
can keep.

## `s3Repository`

A repository in an S3 bucket — AWS, or any S3-compatible store — through
Bun's own `S3Client`. You build the client, with its bucket, endpoint and
credentials; the repository only uses it, so the credentials stay with you
and nothing here reads or prints them.

```ts
import { S3Client } from 'bun';
import { bindBackup, defineBackup, directorySource, s3Repository } from '@softistx/backup';

const client = new S3Client({
	bucket: 'backups',
	endpoint: process.env.S3_ENDPOINT as string, // leave it out for AWS
	region: process.env.S3_REGION as string,
	accessKeyId: process.env.S3_ACCESS_KEY_ID as string,
	secretAccessKey: process.env.S3_SECRET_ACCESS_KEY as string,
});

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [s3Repository({ client, prefix: 'nightly' })],
	recipients: [process.env.BACKUP_RECIPIENT as string],
	tmpDir: '/var/tmp',
});

const created = await backups.create(directorySource({ path: '/srv/uploads' }));
// in the bucket: nightly/uploads/<id>/0.age, …, catalog.age, manifest.json
```

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `client` | `S3Client` (from `bun`) | required | the bucket, its endpoint and its credentials. Every key is written and read through it |
| `prefix` | `string` | none | a folder in the bucket every key goes under: `nightly`, `backups/eu`. Plain segments of letters, digits, `.`, `_` and `-`, separated by `/` — no leading or trailing `/`, no empty, `.` or `..` segment |
| `name` | `string` | `'s3'` | how it is named in `outcomes`, in errors, and in `from`. Two repositories bound together need different names. **Never a credential, nor an endpoint URL that holds one** — it is in every error message |
| `appendOnly` | `boolean` | `false` | for a [versioned bucket whose credentials must not destroy anything](#append-only-a-bucket-that-keeps-what-is-removed): `delete` only hides, and a lock that cannot be removed is overwritten as expired |
| `history` | `S3Target` | none | endpoint, bucket and keys to read old versions with, which `listHidden` and `unhide` need |
| `partSize` | `number` | `16 * 1024 * 1024` (16 MiB) | the part size of a multipart upload, used for an object over 64 MiB. An integer of 5 MiB at least, as S3 requires. S3 takes at most 10 000 parts, so the default stores an object of up to about 156 GiB; raise it for a larger entry |

```ts
interface S3RepositoryOptions {
	client: S3Client;
	prefix?: string | undefined;
	name?: string | undefined;
	partSize?: number | undefined;
	appendOnly?: boolean | undefined;
	history?: S3Target | undefined;
}

interface S3Target {
	endpoint: string;
	bucket: string;
	region?: string | undefined; // 'us-east-1' by default
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken?: string | undefined;
}

function s3Repository(options: S3RepositoryOptions): Repository;
```

What could never work is a bare `TypeError` when you call it, and quotes
nothing you gave:

```ts
s3Repository({ client, prefix: '../backups' });
// TypeError: s3Repository: prefix must be a relative path of plain segments

s3Repository({ client, partSize: 1024 * 1024 });
// TypeError: s3Repository: partSize must be 5 MiB at least
```

The client itself is not checked here — a wrong bucket or a bad key shows up
at the first call, as Bun's `S3Error`.

### How it writes

Each `put` stores the object whole or not at all, then checks it:

- **Up to 64 MiB, one `PUT`**, from the staged file's bytes, with their
  `Content-MD5`. S3 makes such an object visible whole or not at all. The
  bytes are read into memory for it: measured on Bun 1.4.2, through Bun's
  `write`, a 64 MiB object cost about 67 MB of RSS. Your client signs the URL
  (`presign`), with the key's `Content-Type` sent as `write` sends it, and
  `fetch` sends the request, once: Bun's `S3Client.write` has no way to send
  a checksum. A refusal is an `Error` named `S3Error` with the store's code
  in `code`, such as
  `s3 repository: a put was refused: 403 AccessDenied`; neither it nor a
  network failure holds the signed URL. Aborting `signal` cancels the
  request and deletes the key, since the store may already have the bytes —
  what was under that key before included. With `onProgress`, the body is
  streamed, its `Content-Length` set, and counted as the connection takes it.
- **Above 64 MiB, a multipart upload** through Bun's
  `client.file(key).writer({ partSize })`, one part read from disk at a time
  and each one sent before the next is read — measured at +80 MB of RSS for
  a 256 MiB object with the default 16 MiB parts; memory grows with
  `partSize`, not with the object. S3 shows the object only once the upload
  completes with every part. A `partSize` the object does not reach is cut
  to half the object: given less than one part, Bun's writer would send a
  single `PUT` with no checksum.
- **Then the stored size is read back** with `stat`, before `put` resolves.
  A size that differs rejects with
  `s3 repository: an object was not stored whole`; an object that is not
  there at all rejects with Bun's `S3Error`, code `NoSuchKey`. A write the
  store reported and did not keep is caught at backup time, not on the day
  of a restore.

Either rejection lands in that repository's outcome — `create` goes on with
the others and ends with `PARTIAL` or `NOT_STORED`, as for any repository
([below](#several-repositories)):

```ts
// error.outcomes, when the bucket did not keep an object:
[
	{ repository: 'local', stored: true },
	{ repository: 's3', stored: false, error: /* S3Error, code 'NoSuchKey' */ },
]
```

A large upload the store refuses is retried by Bun, then aborted by Bun, and
`put` rejects. One whose staged file cannot be read half-way has no abort to
call: ending Bun's writer completes the upload with the parts it had, so the
repository deletes that object straight after. For that moment the key holds
part of an object — a key no manifest names, since the manifest goes last and
only to a repository that took everything.

### A bucket with a default retention

Amazon S3 and Backblaze B2 refuse a `PUT` with no checksum on a bucket with
Object Lock and a default retention. Every single `PUT` this package sends —
`s3Repository`'s, and `checkS3Bucket`'s probe — carries `Content-MD5`, which
they ask for. The parts of a large object go through Bun's writer, which
sends no checksum: Backblaze B2 takes such an upload, Amazon S3 has not been
tried. A full backup (one object of 84 MB, so in parts), an incremental one
and a restore of each have been run on Backblaze B2 with a one-day
`COMPLIANCE` default retention. Amazon S3 has not: run a backup and `verify`
it there before you rely on it.

### Abandoned uploads: add a lifecycle rule

A multipart upload that never completes — the process killed mid-upload,
the machine lost — leaves its parts in the bucket. They are not objects: no
listing shows them, this package cannot see nor remove them, and the store
bills for them until they are aborted. Give the bucket a lifecycle rule that
aborts incomplete multipart uploads, after a day for example:

```json
{
	"Rules": [
		{
			"ID": "abort-incomplete-uploads",
			"Status": "Enabled",
			"Filter": { "Prefix": "" },
			"AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 }
		}
	]
}
```

```sh
aws s3api put-bucket-lifecycle-configuration --bucket backups \
	--lifecycle-configuration file://lifecycle.json
```

On an S3-compatible store, check that it supports the rule, and set it in
that store's own way otherwise. Objects up to 64 MiB never go in parts, so a
backup whose every object is that size or smaller leaves none.

### How it reads

- `get` starts the download and reads its first chunk: a key that is not
  there gives `undefined` — no `HEAD` first, so no extra round trip, and no
  window in which an object deleted between the two calls fails the stream
  instead. Any other error, such as `AccessDenied`, is Bun's `S3Error`, as
  it is.
- `list` follows the listing page after page, so a prefix holding more than
  1000 keys is listed whole.
- Every object read is cut as soon as it runs past the size its manifest
  gives, whatever the repository — a bucket someone else can write to cannot
  fill `tmpDir`.
- A key — or a `list` prefix, less its trailing `/` — that is not a relative
  path of plain segments is refused with
  `TypeError: s3 repository: a key is not a relative path`. Keys are built by
  this package, so you see it only if you call the repository yourself.

### What the credentials need

The host that runs `create` needs `s3:PutObject` (one `PUT` and multipart
uploads alike), `s3:GetObject` (to read the size back, and for its own
`list`, `verify` and `restore`), `s3:ListBucket`, and `s3:DeleteObject` (to
remove a failed large upload). The [lock](locking.md) uses the same four:
put, list and read under `<backup>/locks/`, then delete. A host that runs
[`prune`](rotation.md), `hold` or `unhold` needs the same four too:
`s3:DeleteObject` removes backups, `s3:PutObject` writes the lock and the
hold. A host that only lists, verifies, restores or runs a dry-run prune
takes no lock, and needs `s3:GetObject` and `s3:ListBucket`.

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Effect": "Allow",
			"Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
			"Resource": "arn:aws:s3:::backups/nightly/*"
		},
		{
			"Effect": "Allow",
			"Action": "s3:ListBucket",
			"Resource": "arn:aws:s3:::backups",
			"Condition": { "StringLike": { "s3:prefix": "nightly/*" } }
		}
	]
}
```

Credentials that can delete can also remove backups. For a host that must not
be able to, see the next section.

### Append-only: a bucket that keeps what is removed

On a **versioned** bucket, a delete that names no version destroys nothing: the
store writes a *delete marker* over the key, and the versions under it stay.
With `appendOnly`, credentials that cannot delete a version, a bucket that
locks each one for a while (Object Lock) and a lifecycle rule that erases
hidden versions later, someone holding the backup host's keys can hide backups
and cannot destroy them before that rule does.

```ts
import { S3Client } from 'bun';
import { bindBackup, defineBackup, s3Repository } from '@softistx/backup';

const connection = {
	endpoint: process.env.S3_ENDPOINT as string, // required here, AWS included
	region: process.env.S3_REGION as string,
	bucket: 'backups',
	accessKeyId: process.env.S3_ACCESS_KEY_ID as string,
	secretAccessKey: process.env.S3_SECRET_ACCESS_KEY as string,
};

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [
		s3Repository({
			client: new S3Client(connection),
			prefix: 'nightly',
			appendOnly: true,
			history: connection, // or other keys, kept off the backup host
		}),
	],
	recipients: [process.env.BACKUP_RECIPIENT as string],
	tmpDir: '/var/tmp',
});
```

What changes with `appendOnly`, and what does not:

- `create` needs **no delete right**. A lock it may not delete is overwritten
  as expired. Without `appendOnly`, such a host's own lock stays live and the
  next `create` fails with `LOCKED`.
- `delete` still calls S3's delete with no version id. `prune` and `unhold`
  therefore still need `s3:DeleteObject`, and without it `prune` rejects with
  the store's `AccessDenied` and removes nothing. Run them where that right
  is, or give it to the host together with a deny of
  `s3:DeleteObjectVersion`.
- `list`, `verify` and `restore` see the current state only: a pruned backup
  is not there.
- **The bucket must be versioned, and `s3Repository` never checks it.** On a
  bucket that is not, a delete destroys: ask with
  [`checkS3Bucket`](#checking-the-bucket).

#### Checking the bucket

With a setting missing, every backup still succeeds and nothing says the copies
can be erased. `checkS3Bucket(target, { prefix?, signal? })` asks the bucket.
Run it when the storage is configured, with the credentials the backup host
will hold.

```ts
import { checkS3Bucket } from '@softistx/backup';

const found = await checkS3Bucket(connection, {
	prefix: 'nightly',
	signal: AbortSignal.timeout(30_000),
});

const kept =
	found.status === 'checked' &&
	found.versioning !== 'off' &&
	(found.deleteVersion === 'denied' || found.deleteVersion === 'locked');
```

`connection` is an `S3Target`: `{ endpoint, bucket, region?, accessKeyId,
secretAccessKey, sessionToken? }`, the endpoint an origin, asked path-style.
The result holds closed values only: no text from the store, no key, no
endpoint.

| `status` | means |
| --- | --- |
| `unreachable` | nothing answered at the endpoint |
| `wrong-key` | the store does not know the access key or secret, or the token expired |
| `no-bucket` | the bucket does not exist |
| `checked` | the points below |

| Point | Values |
| --- | --- |
| `write`, `read`, `list` | `ok`, `refused` (HTTP 403), `failed`, `not-tried`. `read` is `ok` only when the bytes come back the same |
| `versioning` | `on`, `off` (suspended included), `not-allowed` (the credentials may not read the setting: it says nothing about it), `failed` |
| `retention` | `{ state: 'on', mode: 'governance' \| 'compliance', duration: { unit: 'days' \| 'years', count } }`, or `{ state: 'off' \| 'not-allowed' \| 'failed' }` |
| `remove` | removing the object as `prune` removes a backup, with no version id: `ok`, `refused`, `failed`, `not-tried`. A host that only runs `create` may well read `refused` |
| `deleteVersion` | `denied` (`AccessDenied`), `locked` (the store said the object is locked), `allowed` (**the version is destroyed: not protected**), `failed`, `not-tried` (nothing written, or no version id, as on a bucket without versioning) |

- `denied` and `locked` are both refusals. AWS answers `AccessDenied` for a
  lock too, so `denied` does not say which of the two held. Whether the lock
  holds is what `retention` answers.
- A host with only the rights in [the table below](#the-rights) reads
  `versioning` and `retention` as `not-allowed`; add `s3:GetBucketVersioning`
  and `s3:GetBucketObjectLockConfiguration` to have them answered.
  `deleteVersion` `denied` or `locked` already shows a version id was given,
  so the bucket keeps versions.
- It writes one small object at `<prefix>/.bucket-check`, a key no backup name
  can take, tries to delete that version by its id, then deletes it with no
  id. Each check leaves versions there, which your lifecycle rule erases.
- It rejects with the signal's `reason` once `signal` aborts, which can leave
  the object current until the next check. A `prefix` or an endpoint that
  could never work is a bare `TypeError`.
- It asks about the settings only: not the lifecycle rule, nor whether the
  credentials hold rights they should not, a bypass of governance retention
  among them.

#### The bucket

Object Lock is chosen when the bucket is created, and turns versioning on.
With AWS's CLI:

```sh
aws s3api create-bucket --bucket backups --object-lock-enabled-for-bucket
# outside us-east-1, add the region, or the call is refused:
#   --region eu-west-3 \
#   --create-bucket-configuration LocationConstraint=eu-west-3
aws s3api put-object-lock-configuration --bucket backups \
	--object-lock-configuration \
	'{"ObjectLockEnabled":"Enabled","Rule":{"DefaultRetention":{"Mode":"COMPLIANCE","Days":30}}}'
aws s3api put-bucket-lifecycle-configuration --bucket backups \
	--lifecycle-configuration file://lifecycle.json
```

```json
{
	"Rules": [
		{
			"ID": "erase-hidden",
			"Status": "Enabled",
			"Filter": { "Prefix": "" },
			"NoncurrentVersionExpiration": { "NoncurrentDays": 30 },
			"Expiration": { "ExpiredObjectDeleteMarker": true },
			"AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 }
		}
	]
}
```

The default retention locks each new version, with no header from this
package: in `COMPLIANCE` mode nobody can delete it or shorten the lock until it
ends, the account's owner included. `NoncurrentDays` is how long a hidden or
overwritten version can still be brought back; a locked one is kept until its
lock ends whatever the rule says. These are AWS's forms, **not exercised by
this package**: set and check them in your store's own way.

**Retention runs from each object's own write.** An incremental or
differential points at objects written by the backups before it, so the full
backup's objects are locked from the day of the full. Make `Days` longer than
the longest chain (from its full to its last incremental) **plus** the age you
want that last backup to stay protected. With a full every 7 days and 30 days
kept, that is more than 36.

#### Expired locks

A host with no delete right cannot remove its own lock files: each run leaves
one, overwritten as expired, and every later run reads them all (32 at a
time, the lease renewed meanwhile). A `prune` run by a host that may delete
removes them. Otherwise let the lifecycle do it, with one more rule per
backup name:

```json
{
	"ID": "drop-old-locks",
	"Status": "Enabled",
	"Filter": { "Prefix": "nightly/uploads/locks/" },
	"Expiration": { "Days": 2 }
}
```

On a versioned bucket this rule **hides** a lock file two days after it was
last written (a live lock is rewritten at every renewal, so it is never that
old): the file leaves the listing, so runs stop reading it. It does not erase
it: the versions under the marker are erased by `NoncurrentVersionExpiration`,
and a `COMPLIANCE` lock keeps each one until its retention ends. This rule's
behaviour has not been observed by this package.

#### The rights

Give each host only its own line. None needs a right over the lifecycle, the
retention, its bypass, or the bucket's configuration.

| Host | Rights |
| --- | --- |
| runs `create` (and reads) | `s3:PutObject`, `s3:GetObject`, `s3:ListBucket`, `s3:AbortMultipartUpload` |
| runs `prune`, `hold`, `unhold` | the same, plus `s3:DeleteObject`, with a **deny** of `s3:DeleteObjectVersion` |
| runs `listHidden`, `unhide` | the first line, plus `s3:ListBucketVersions` and `s3:GetObjectVersion` |

The explicit deny matters. On MinIO, `s3:DeleteObject` alone deleted an
**unlocked** version by its id; the deny refused it, and a delete without an
id still worked. The lock is what protects a version while it lasts, the deny
what protects it afterwards.

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Effect": "Allow",
			"Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:AbortMultipartUpload"],
			"Resource": "arn:aws:s3:::backups/nightly/*"
		},
		{
			"Effect": "Allow",
			"Action": "s3:ListBucket",
			"Resource": "arn:aws:s3:::backups",
			"Condition": { "StringLike": { "s3:prefix": "nightly/*" } }
		},
		{
			"Effect": "Deny",
			"Action": "s3:DeleteObjectVersion",
			"Resource": "arn:aws:s3:::backups/*"
		}
	]
}
```

#### Bringing a backup back

With `history`, the bound backup lists what was removed or written over, and
writes it back. `history` is needed because Bun's `S3Client` cannot ask for
versions: the package signs those requests itself, path-style, to an
`endpoint` that is an origin (no path).

```ts
const { backups: hidden, altered, unreadable } = await backups.listHidden();
// hidden:  [{ id, hiddenAt, createdAt, kind, parent, storedSize }]
// altered: [{ id, alteredAt, createdAt, kind, parent, storedSize }]

const { restored } = await backups.unhide(hidden[0].id);
// restored: the ids written to, the ones it builds on first
await backups.hold(hidden[0].id); // or the next prune removes it again
```

| Call | Takes | Gives |
| --- | --- | --- |
| `listHidden({ from? })` | the repository's name, the first by default | `{ repository, backups, altered, unreadable }`; no key to decrypt, no lock |
| `unhide(id, { from?, manifests?, overrideLocks? })` | a backup id | `{ id, repository, restored, overriddenLocks, signaturesLeft }`; under the lock |

- `backups` are those whose manifest is hidden. `altered` are still listed
  but not as a whole version of the backup says they should be: an object or
  the manifest written over, or a key hidden. An id with several manifests is
  in `altered`, removed or not, and **stays there after `unhide`**, until the
  lifecycle has erased all but one: the others are still kept. That does not
  stop `verify`, `restore` or `prune`. Lock and hold files never count.
  `listHidden` compares versions and reads contents only where a key held
  several: `verify` is what checks every object. Without any key, a
  `manifest.sig` written over while the signatures differ is not reported,
  as nothing says which of them is right.
- `unhide` takes no version on its age. It reads **every** version of the
  manifest, and counts each distinct one that is this backup's: it reads, and
  with `trusted` keys (or `signing`) one of them signed it. A version that
  does not is passed over.
- **One manifest** is written back, once every object it names is found among
  all the versions kept, matching its size and SHA-256.
- **Several** reject with `AMBIGUOUS`, keys or not, even when some miss
  objects: `create` writes one manifest per id, so someone else wrote the
  others. `error.versions` and the message list each version id and date, and
  say which are incomplete. Choose one:

  ```ts
  await backups.unhide(id, { manifests: { [id]: versionId } });
  ```

- A version the store listed and then does not give stops the call
  (`INTEGRITY`): passed over, another would be taken in its place.
- Without a `trusted` key, `manifest.sig` versions that differ cannot be told
  apart: the manifest and its objects are written back, the signature is left
  as it is, and the backup's id is in `signaturesLeft`. Call `unhide` again
  with the public key to bring the signature back.
- It writes what differs, as new versions: it needs `s3:PutObject` and no
  delete right. It does so for the backup and every one it builds on, the
  manifest last. All of them are checked before anything is written, so one
  the store has already erased part of is refused with `INTEGRITY`. Objects
  are therefore downloaded twice. `restored` is empty when nothing was wrong.
  A lifted or placed hold is not brought back.
- When `overrideLocks` went past a lock and the call then fails, the error
  thrown carries the lock keys in `overriddenLocks`.

#### After a takeover

Someone had the backup host's keys. **If the signing key was on that host, a
signature proves nothing**: the thief could sign a manifest of their own, so
judge the versions by their dates against when your backups ran. In this
order:

1. **Revoke those keys**, so nothing more is written over.
2. **Clear the locks** they left, with the administrator's rights: list
   `<prefix>/<backup>/locks/` and delete what no running `create` or `prune`
   of yours wrote. A lock file that does not read, or whose `expiresAt` is far
   ahead, holds every run off and never goes stale. Where you cannot delete,
   `unhide(id, { overrideLocks: true })` goes past them for that one call and
   reports their keys in `overriddenLocks`, on the result or on the error. Use
   it only when nothing else writes to the repository: it is what the lock
   protects against.
3. **Find what changed**: `listHidden()`, with `history` keys that the thief
   never had, and the public signing key in `trusted`.
4. **Bring each one back** with `unhide(id)`, then `verify(id, { identities })`.
5. **`hold` them**, so a `prune` does not remove them. `hold` never goes past
   a lock: where step 2 only overrode them, have them cleared first, or `hold`
   rejects with `LOCKED`.

All of it must happen before `NoncurrentDays` and the retention let the store
erase the versions.

#### What this costs, and what it does not cover

- Hidden versions are billed until the lifecycle erases them, and
  `maxTotalSize` counts only what is current.
- Every lock, and every renewal of one, is a version the retention keeps.
- `PutObject` lets a holder overwrite. Your versions stay for as long as
  `NoncurrentDays` and the lock keep them, not longer: notice within that
  time.
- Without signing, a thief who writes a whole consistent backup of their own
  cannot be told from yours.
- Closing the account, or its owner changing the lifecycle, is outside what
  the bucket can protect.

#### What has been tried

Observed against MinIO with a default `COMPLIANCE` retention: a `PUT` and a
multipart upload are locked with no lock header, and MinIO asks for no
checksum — [other stores do](#a-bucket-with-a-default-retention); a delete without an id is
`403 AccessDenied` for keys with no delete right, and `204` with a delete
marker for keys with it; a delete of a locked version by id is refused
(`400 InvalidRequest`, or `403` without the right). The package's own specs run
on SeaweedFS with versioning, without a lock. `checkS3Bucket` is specified on
SeaweedFS, and on MinIO by a spec that needs Docker
(`BACKUP_MINIO_IMAGE=… bun test minio.spec`).

Observed on Backblaze B2 with a `COMPLIANCE` default retention and an
application key with no `deleteFiles` capability: a `PUT` with `Content-MD5`
and a multipart upload are accepted; a delete without an id hides the object;
a delete of a version by id is refused.

**Not confirmed on Backblaze B2**: whether a key allowed to delete files can
delete an unlocked version; reading versions with `history`; the lifecycle
behaviour. **Not confirmed on AWS S3**: those, and all of the above. Try them
on your store before you rely on them:

```sh
S3_ENDPOINT=… S3_REGION=… S3_BUCKET=… S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… \
	bun packages/backup/scripts/object-lock-probe.ts
```

The script is in [the repository](https://github.com/softistx/data/blob/develop/packages/backup/scripts/object-lock-probe.ts),
not in the npm package. Run it with a test bucket with a short retention: what
it writes stays locked.

### Why not `write(key, Bun.file(path))`

It is the obvious call, and it is not used: measured on Bun 1.4.2 against an
S3-compatible store, it held about 700 MB of RSS more for a 256 MiB file.
Feeding Bun's writer the chunks of `Bun.file(path).stream()` held as much,
flushed or not; one `slice` of `partSize` at a time, each flushed, held
+80 MB. Keep it in mind if you write your own repository on Bun's
`S3Client`.

### Beside a local folder

Bound together, each repository has its own outcome, and every read names
the one it reads from:

```ts
import { S3Client } from 'bun';
import {
	BackupError,
	bindBackup,
	defineBackup,
	directorySource,
	localRepository,
	s3Repository,
} from '@softistx/backup';

const backups = bindBackup(defineBackup({ name: 'uploads' }), {
	repositories: [
		localRepository({ path: '/mnt/backups' }), // 'local'
		s3Repository({ client: new S3Client({ bucket: 'backups' }), prefix: 'nightly' }), // 's3'
	],
	recipients: [process.env.BACKUP_RECIPIENT as string],
	tmpDir: '/var/tmp',
	signing: { key: await Bun.file('/etc/backup/signing.pem').text() },
});

try {
	const created = await backups.create(directorySource({ path: '/srv/uploads' }));
	// created.outcomes: [{ repository: 'local', stored: true }, { repository: 's3', stored: true }]
	await backups.verify(created.id, { from: 's3' }); // reads the bucket back, no key
} catch (error) {
	if (error instanceof BackupError && error.code === 'PARTIAL') {
		console.error(error.message, error.outcomes.filter((outcome) => !outcome.stored));
		process.exit(2);
	}
	throw error;
}

const { backups: held } = await backups.list({ from: 's3' });
```

`new S3Client({ bucket })` alone takes its endpoint, region and credentials
from the environment, as Bun documents: `S3_ENDPOINT`, `S3_REGION`,
`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, or their `AWS_` forms.

## Several repositories

Give `bindBackup` more than one and `create` writes to every one of them at
once:

- **Each object goes to every repository still in the run**, in parallel,
  and the next object starts when all of them have taken it. The object is
  staged once in `tmpDir`, whatever the number of repositories.
- **A repository that fails is left out from then on**: the others go on, and
  it is sent nothing more.
- **The manifest goes only where everything landed** — and, with `signing`,
  its signature just before it, the same way. A repository that missed one
  object, or the signature, never gets a manifest, so it holds no backup —
  only objects nobody lists.
- **When every repository has failed, the source is not read further**: there
  is nowhere left to put it.
- **Each repository has its own [lock](locking.md)**: one whose lock another
  `create` holds fails at the start with `LOCKED` in its outcome, and the
  others go on. When all of them are locked, the source is not opened. One
  whose lease runs out part-way fails with `LEASE_LOST`, and is sent nothing
  more from then on.

`create` resolves only when every repository holds the backup. Otherwise:

| Code | When | `error.outcomes` | `error.id` |
| --- | --- | --- | --- |
| `PARTIAL` | some repositories hold it, some do not | one per repository, in the order given | the backup's id: the copies that were stored are complete, and stay |
| `NOT_STORED` | none holds it | one per repository, each with its error | the id it would have had |

```ts
type RepositoryOutcome =
	| { repository: string; stored: true }
	| { repository: string; stored: false; error: unknown }; // the repository's own error, as it threw it
```

```ts
import { BackupError } from '@softistx/backup';

try {
	await backups.create(directorySource({ path: '/srv/uploads' }));
} catch (error) {
	if (error instanceof BackupError && error.code === 'PARTIAL' && error.id) {
		for (const outcome of error.outcomes) {
			if (!outcome.stored) console.error(`${outcome.repository}:`, outcome.error);
		}
		// The stored copies are whole: check one.
		const stored = error.outcomes.find((outcome) => outcome.stored);
		if (stored) await backups.verify(error.id, { from: stored.repository });
	} else {
		throw error;
	}
}
```

`outcome.error` is whatever the repository threw — for `localRepository`,
Node's file errors (`ENOSPC`, `EACCES`, …); for `s3Repository`, Bun's
`S3Error` (`AccessDenied`, `NoSuchKey`, …) or
`s3 repository: an object was not stored whole`. Log it with care: a repository
you wrote decides what its errors hold.

**Reads use one repository**: `list`, `verify` and `restore` read from the
first one given unless told `from`, by name. They never fall back to another
on their own, so a failure always names the repository it came from.

```ts
await backups.list({ from: 'nas' });
await backups.verify(id, { from: 'nas' });
await backups.restore(id, target, { identities, from: 'nas' });
```

## Writing a repository

Besides what follows, `listSized(prefix)` is optional: every key under
`prefix` with its size. A [light verify](format-2.md#light-verify) reads
everything without it.

A repository is four methods and a name, plus two optional members. Keys are relative, `/`-separated
paths that this package builds — `uploads/20261003T221500123Z-9f3a61c0/0.age`
— and a repository stores the bytes it is given under them, as they are.

```ts
interface Repository {
	readonly name: string;
	put(key: string, file: string, options?: {
		signal?: AbortSignal | undefined;
		onProgress?: ((uploaded: number) => void) | undefined;
	}): Promise<void>;
	get(key: string): Promise<ReadableStream<Uint8Array> | undefined>;
	list(prefix: string): AsyncIterable<string>;
	delete(key: string): Promise<void>;
}
```

| Member | What the rest of the package relies on |
| --- | --- |
| `name` | how it is named in outcomes, errors and `from`: `local`, `s3`, or what you choose. **Never a credential, nor a URL that holds one** — it is in every error message |
| `put(key, file)` | stores the local file at `file` under `key`, **whole or not at all**: a key is never visible holding part of its bytes, and once it resolves the bytes are as durable as the store makes them. Overwrites. The file is removed once every repository has resolved, so read it **before** resolving. `options.signal` is the call's: a repository that can cancel an upload does; one that ignores it is abandoned on abort, not waited for. `options.onProgress`, there when the caller of `create` asked for [progress](getting-started.md#progress-and-stalls), takes the bytes of `file` accepted so far, a total; a repository that never calls it is counted once `put` resolves |
| `get(key)` | the bytes under `key`, or `undefined` when there are none. `undefined` for the manifest is `NOT_FOUND`; for `manifest.sig`, when `trusted` keys are set, `SIGNATURE`; for an object, `INTEGRITY`. The package reads no more than 65 bytes of `manifest.sig` and 64 MiB and one byte of a manifest, and stops reading an object as soon as it runs past the size its manifest gives — so a repository that sends more cannot fill `tmpDir`. It cancels the rest of the stream |
| `list(prefix)` | every key that starts with `prefix`, in any order, keys of writes in progress left out — and **every key whose `put` has resolved**, from that moment on: the [lock](locking.md#how-it-works) is safe only on a store that does this, and a listing that lags behind writes would let two writers in. A local folder and AWS S3 do; SeaweedFS's S3 gateway is covered by the package's own spec. The package lists `<backup>/` and keeps the keys that end in `/manifest.json` — `prune` keeps every key under a backup id — `<backup>/locks/` for the lock, and `<backup>/holds/` for the holds |
| `appendOnly`, `history` | optional. `appendOnly: true` says `delete` hides and may be refused: a lock that cannot be removed is then overwritten as expired. `history` (`list(prefix)` of `ObjectVersion`, newest first per key, and `get(key, versionId)`) is what `listHidden` and `unhide` read |
| `delete(key)` | removes `key`; one that is not there is not an error. `create` calls it to remove its lock, and a stale one; one that throws there does not fail the run, since the lock goes stale on its own. From 0.5, `prune` calls it for every key of each backup it removes, the manifest first, and `unhold` for a hold: one that throws there rejects that call |

Whole-or-nothing is the one rule that matters: the manifest is how a backup
comes to exist, so a manifest visible half-written would be a backup that
reads as `unreadable`, and a half-written object one that fails `INTEGRITY`.
Write to a temporary key and rename, or use a store whose writes are atomic
by nature, as an object store's single `PUT` is.

`put` can be called for several keys at once — two `create`s running
together, say — so it must not assume it has the store to itself.

An in-memory repository, for specs:

```ts
import type { Repository } from '@softistx/backup';

export function memoryRepository(name = 'memory'): Repository & { keys: () => string[] } {
	const stored = new Map<string, Uint8Array<ArrayBuffer>>();
	return {
		name,
		keys: () => [...stored.keys()].sort(),
		async put(key, file) {
			// Read the whole file before resolving: it is removed afterwards.
			stored.set(key, await Bun.file(file).bytes());
		},
		async get(key) {
			const bytes = stored.get(key);
			return bytes ? new Blob([bytes]).stream() : undefined;
		},
		async *list(prefix) {
			for (const key of stored.keys()) if (key.startsWith(prefix)) yield key;
		},
		async delete(key) {
			stored.delete(key);
		},
	};
}
```

Wrapping a repository is how to test what happens when one fails — this one
fails every `put` of a backup after the first `failFrom`, as the package's
own spec does. Lock files pass through, so the failure lands on an object
rather than on the [lock](locking.md):

```ts
import type { Repository } from '@softistx/backup';

export function failing(inner: Repository, failFrom: number): Repository {
	let puts = 0;
	return {
		name: inner.name,
		async put(key, file) {
			if (key.split('/')[1] === 'locks') return inner.put(key, file); // <backup>/locks/…
			if (puts >= failFrom) throw new Error('the store is unreachable');
			puts += 1;
			await inner.put(key, file);
		},
		get: (key) => inner.get(key),
		list: (prefix) => inner.list(prefix),
		delete: (key) => inner.delete(key),
	};
}
```

Bound beside a working repository, `failing(memoryRepository('bad'), 1)`
makes `create` reject with `PARTIAL`, and the `bad` repository holds one
object and no manifest.

Next: [sources and targets](sources-and-targets.md), for what goes in and
where it comes back out.
