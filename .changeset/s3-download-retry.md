---
'@nxgt/s3': patch
---

`@nxgt/s3/testing` retries the SeaweedFS download on a transient failure: a network error (also while the archive is read), a 5xx or a 429, four tries with a growing pause. A 404 and a checksum mismatch still fail at once. `download` takes `attempts` and `delay` for the specs.
