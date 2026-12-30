# @softistx/scan

A **ClamAV** client on Bun that streams. It speaks `clamd`'s own protocol, so a
body can be scanned while it goes somewhere else, and it answers with a verdict
as data. A scanner that cannot answer is an error, **never** `clean`.

```ts
import { createScanner } from '@softistx/scan';

const scanner = createScanner({ host: 'clamav', port: 3310 });

const verdict = await scanner.scan(file); // bytes, a Blob or a ReadableStream
if (verdict.status === 'infected') refuse(verdict.signature);
if (verdict.status === 'unscannable') decide(verdict.reason); // your policy
```

ClamAV finds mostly known threats. `clean` means it found nothing, not that a
file is safe: see [What it does not do](#what-it-does-not-do).

## Install

```sh
bun add @softistx/scan typescript @types/bun
```

- **Bun 1.4 or later, and Bun only.** The client is built on `Bun.connect`.
- `typescript` `^6.0.3 || ^7.0.0`: required peer.
- `@types/bun`: required to typecheck.
- A `clamd` you run yourself: see [the server guide](docs/guide/server.md).
  `clamd` has **no authentication**, so never publish its port.

## Testing

`@softistx/scan/testing` has a scanner with no server and the EICAR test file:

```ts
import { eicar, fakeScanner } from '@softistx/scan/testing';

const scanner = fakeScanner({ verdict: { status: 'infected', signature: 'Test' } });
await upload(eicar(), scanner);
scanner.scans[0]?.bytes; // what your code gave it
```

## What it does not do

- It does not find what ClamAV has no signature for.
- **An archive member `clamd` skips for its size is not reported.** A zip whose
  only member is over `MaxFileSize` answers `clean`, even with
  `AlertExceedsMax yes`.
- It does not store, quarantine or delete anything, and it keeps no verdict.
- It does not retry, pool connections or queue scans.
- It does not run or update `clamd`.

## API

### `createScanner(options)`

| Option | Default | |
| --- | --- | --- |
| `host` | | host name, IPv4 or IPv6 address of `clamd` |
| `port` | `3310` | its `TCPSocket` |
| `path` | | its `LocalSocket`, instead of `host` and `port` |
| `connectTimeoutMs` | `5000` | how long a connection may take |
| `timeoutMs` | `120000` | how long one scan or command may take, connection included |
| `maxBytes` | none | a longer body is `unscannable`, `too-large` |

A wrong option is a `TypeError` naming it. Nothing is connected until a call,
and each call takes a connection of its own.

The `Scanner` it returns:

- `scan(body, { signal, timeoutMs })` resolves to a `Verdict`. `body` is a
  `Uint8Array`, an `ArrayBuffer`, a `Blob` or a `ReadableStream<Uint8Array>`.
  A stream is cancelled when the scan stops before its end, and an error of its
  own is thrown as it is.
- `open({ signal, timeoutMs })` resolves to a `ScanSession`, fed by hand:
  `write(chunk)`, `end()` for the verdict, `abort()`. The `timeoutMs` covers
  the whole session.
- `ping()` resolves when `clamd` answers.
- `version()` resolves to `{ engine, signatures, signatureDate }`; the last two
  are absent when no database is loaded.

### `Verdict`

| `status` | With | When |
| --- | --- | --- |
| `clean` | | nothing was found |
| `infected` | `signature` | a signature matched |
| `unscannable` | `reason: 'encrypted'` | `Heuristics.Encrypted.*`, with `AlertEncrypted` |
| | `reason: 'limits'` | `Heuristics.Limits.Exceeded*`, with `AlertExceedsMax` |
| | `reason: 'too-large'` | past `StreamMaxLength`, or past your `maxBytes` |

`ScanBody`, `ScanOptions`, `ScannerOptions`, `ScanSession`, `ScannerVersion`,
`UnscannableReason` and `ScanFailureCode` are exported as types.

### `@softistx/scan/testing`

- `fakeScanner(options)` is a `Scanner` that records each scan in `scans`
  (`bytes`, `state`). `options` is `{ verdict }` (default: clean),
  `{ failure: code }` for a scanner that is down, or `{ script }`: an array of
  `{ verdict }` or `{ failure }`, one per scan, or a function of its number.
- `eicar()` returns the EICAR test file's bytes, put together at run time.

## Errors

A `ScanFailure` means there is no verdict. Refuse or hold the body; never treat
it as clean.

| `code` | |
| --- | --- |
| `UNREACHABLE` | no connection to `clamd` |
| `TIMEOUT` | no verdict in `timeoutMs` |
| `PROTOCOL` | the connection closed with no complete reply, or the reply is unknown |
| `ABORTED` | your signal, or `abort()`; the signal's reason is in `cause` |

## Traps

- `unscannable` is not `clean`. Decide what an encrypted archive gets.
- Without `AlertEncrypted yes`, a password protected zip answers `clean`.
- A scan sent while `clamd` reloads its signatures can wait about 30 seconds:
  do not set `timeoutMs` below that.
- `clamd` refuses a body past `StreamMaxLength` (100M unless configured): set
  it to the largest upload you accept.
- With a `ReadableStream` you also send elsewhere, `tee()` it first. A verdict
  can come before the end, and the scan then cancels its branch only.
- A session you `open` and neither `end` nor `abort` holds its connection until
  `timeoutMs`.

## Documentation

- [Scanning](docs/guide/scanning.md): streams, sessions, deadlines.
- [The server](docs/guide/server.md): `clamd.conf`, network, memory.
- [Testing](docs/guide/testing.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Roadmap](docs/roadmap.md)

## License

MIT
