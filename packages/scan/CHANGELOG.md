# @softistx/scan

## 0.1.1

### Patch Changes

- [#561](https://github.com/softistx/data/pull/561) [`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change.

## 0.1.0

### Minor Changes

- [#557](https://github.com/softistx/data/pull/557) [`2c7cb40`](https://github.com/softistx/data/commit/2c7cb40882611541b5d6d50fdda3681b3c295c40) Thanks [@SteveGT96](https://github.com/SteveGT96)! - First release: a ClamAV client on Bun that streams. `createScanner` scans bytes,
  a `Blob` or a `ReadableStream`, or a session fed by hand, and answers
  `clean`, `infected` or `unscannable`; a scanner that cannot answer throws
  `ScanFailure`. `@softistx/scan/testing` has a fake scanner and the EICAR test
  file.
