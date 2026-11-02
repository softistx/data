---
'@nxgt/s3': minor
---

`@nxgt/s3/testing` caches the SeaweedFS binary in a per-user folder by default, `$XDG_CACHE_HOME/nxgt/seaweedfs` else `~/.cache/nxgt/seaweedfs`, instead of `node_modules/.cache/@nxgt/s3/seaweedfs`: a clean install keeps it and repositories share one copy. `cacheDir`, `binary` and `$WEED_BIN` keep their precedence, the checksum check stays, and concurrent first downloads stay safe. `defaultCacheDir` now takes `(env, home)` instead of a working directory. The docs show how to cache it in CI with `actions/cache`.
