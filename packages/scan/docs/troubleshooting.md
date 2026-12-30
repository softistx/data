# Troubleshooting

This package's error class is `ScanFailure`, with a `code` of `UNREACHABLE`,
`TIMEOUT`, `PROTOCOL` or `ABORTED`. It means there is no verdict: never treat
the body as clean. A wrong argument is a `TypeError` instead. An error of your
own stream reaches you as it is.

## Connecting

### `could not connect to clamd`

`UNREACHABLE`. Nothing listens at that address, or the socket path does not
exist. `clamd` also takes a while to start: it loads its signatures first.
Check `host`, `port` or `path`, and that both ends share a network.

### `could not connect to clamd in 5000ms`

`UNREACHABLE`. The address did not answer: usually a host that does not exist
or a network rule dropping the connection.

## While scanning

### `no verdict from clamd in 120000ms`

`TIMEOUT`. The body took longer than `timeoutMs`, from your source or in
`clamd`. Raise it for large uploads.

```ts
await scanner.scan(body, { timeoutMs: 300_000 });
```

### `clamd closed the connection before a complete reply`

`PROTOCOL`. `clamd` stopped or restarted (check its memory limit), or closed an
idle connection after its own `ReadTimeout` or `CommandReadTimeout`. Scan
again.

### `clamd gave an unexpected reply`

`PROTOCOL`. The message quotes the reply. An `ERROR` reply is `clamd` failing to
scan (read its log); anything else means the port is not `clamd`'s.

### `clamd sent a reply without an end`

`PROTOCOL`. The port is not `clamd`'s.

### `clamd called a body clean before it was all sent`

`PROTOCOL`. The verdict came before the body was complete, so it covers only a
part of it. The port is probably not `clamd`'s.

### `the scan was aborted`

`ABORTED`. Your signal fired, or `abort()` was called. `cause` holds the
signal's reason.

## Arguments

### `write after end`

A session takes no more chunks once `end()` is called.

### `write takes a Uint8Array`

Encode a string first: `new TextEncoder().encode(text)`.

### `scan takes a Uint8Array, an ArrayBuffer, a Blob or a ReadableStream`

Pass one of those. A `Bun.file(path)` is a `Blob`.

### `createScanner: host must be a non-empty string`

Give `host`, or `path` for a Unix socket. This is often an environment variable
that is not set. The other options are refused the same way, each named.

### `fakeScanner: the script has no scan number`

Your code scanned more times than the script has entries.

## Verdicts

### A known test file answers `clean`

`clamd` has no database yet, or the file is not exactly the test file. Build it
with `eicar()` and check `version()` reports `signatures`.

### `unscannable`, `too-large`, for a small file

`StreamMaxLength` or your `maxBytes` is lower than you think. See
[the server guide](guide/server.md).
