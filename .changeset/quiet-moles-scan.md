---
"@softistx/scan": minor
---

First release: a ClamAV client on Bun that streams. `createScanner` scans bytes,
a `Blob` or a `ReadableStream`, or a session fed by hand, and answers
`clean`, `infected` or `unscannable`; a scanner that cannot answer throws
`ScanFailure`. `@softistx/scan/testing` has a fake scanner and the EICAR test
file.
