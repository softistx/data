# Scanning

## A whole body

```ts
await scanner.scan(new Uint8Array(buffer));
await scanner.scan(Bun.file('report.pdf'));
await scanner.scan(request.body ?? new Uint8Array());
```

An empty body is an ordinary scan. A string is refused: encode it first.

## While it goes somewhere else

```ts
const [toScan, toStore] = upload.stream().tee();
const [verdict] = await Promise.all([scanner.scan(toScan), store(toStore)]);
if (verdict.status !== 'clean') await remove();
```

Keep what you store out of reach until the verdict is `clean`.

## A session

For a body that arrives through callbacks:

```ts
const session = await scanner.open({ signal });
try {
	for await (const chunk of source) await session.write(chunk);
	const verdict = await session.end();
} finally {
	session.abort(); // does nothing after a verdict
}
```

- Await each `write`: it waits while `clamd` is not keeping up.
- `clamd` may answer before the end, when the body is too large. Further writes
  then resolve at once and send nothing, and `end()` gives that verdict.
- A chunk can be reused once its `write` has resolved.

## Deadlines

`timeoutMs` (120 seconds unless you say) covers a whole scan, waiting for your
source included. `connectTimeoutMs` (5 seconds) covers the connection. A signal
ends a call at any point, with `ScanFailure` `ABORTED`.

```ts
await scanner.scan(body, { signal: request.signal, timeoutMs: 300_000 });
```

## A policy

```ts
import { ScanFailure } from '@softistx/scan';

async function accept(body: Blob): Promise<boolean> {
	try {
		const verdict = await scanner.scan(body);
		return verdict.status === 'clean';
	} catch (error) {
		if (error instanceof ScanFailure) return false; // hold it, scan it later
		throw error;
	}
}
```
