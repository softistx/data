# The server

The package talks to a `clamd` you run, for example from the
`clamav/clamav-debian` image.

## Network

`clamd` has **no authentication**: whoever reaches its port can scan, and can
also stop it. Never publish the port. Put it on a private network with the
services that scan, or use its `LocalSocket` (the `path` option).

## Recommended `clamd.conf`

```
LogTime yes
LocalSocket /tmp/clamd.sock
TCPSocket 3310
User clamav
Foreground yes
ConcurrentDatabaseReload no
MaxThreads 4
MaxQueue 40
StreamMaxLength 110M
MaxFileSize 110M
MaxScanSize 400M
MaxScanTime 60000
MaxRecursion 12
MaxFiles 5000
AlertEncrypted yes
AlertExceedsMax yes
HeuristicScanPrecedence no
```

| Setting | Why |
| --- | --- |
| `StreamMaxLength` | the largest body accepted; past it the verdict is `unscannable`, `too-large` |
| `AlertEncrypted` | without it an encrypted archive answers `clean` |
| `AlertExceedsMax` | reports most scans a limit cut short, as `unscannable`, `limits` |
| `ConcurrentDatabaseReload no` | keeps memory down; scans wait while signatures reload |

## Memory and time

Measured with the configuration above: about 1 GB at rest and 1.8 GB at the
peak of a reload. A scan sent during a reload waited about 33 seconds.

## Limits

- ClamAV finds mostly known threats.
- **A skipped archive member can answer `clean`.** A zip holding only a member
  larger than `MaxFileSize` answers `clean`, with `AlertExceedsMax yes`. Its
  other members are still scanned. If that matters, refuse the archives you
  cannot unpack and check yourself.

## Checking it

```ts
await scanner.ping();
const { engine, signatures, signatureDate } = await scanner.version();
```

An old `signatureDate` means the updater (`freshclam`) stopped.
