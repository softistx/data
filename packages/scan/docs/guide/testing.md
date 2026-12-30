# Testing

## Without a server

```ts
import { fakeScanner } from '@softistx/scan/testing';

fakeScanner(); // every body is clean
fakeScanner({ verdict: { status: 'unscannable', reason: 'encrypted' } });
fakeScanner({ failure: 'UNREACHABLE' }); // the scanner is down
fakeScanner({ script: [{ failure: 'TIMEOUT' }, { verdict: { status: 'clean' } }] });
fakeScanner({ script: (index) => ({ verdict: { status: 'clean' } }) });
```

It is a `Scanner`: give it where your code takes one. `scans` records each scan
or session, with the `bytes` written and a `state` (`open`, `ended`,
`aborted`). It applies no `timeoutMs` and no `maxBytes`: script the outcome you
want to test.

## With a server

`eicar()` returns the standard harmless test file, which every antivirus
reports. Its bytes are put together when you call it, so that your repository
does not hold a file a scanner would quarantine.

```ts
import { eicar } from '@softistx/scan/testing';

const verdict = await scanner.scan(eicar());
// { status: 'infected', signature: 'Eicar-Test-Signature' }
```
