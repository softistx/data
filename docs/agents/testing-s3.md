# Specs on SeaweedFS

- **`@softistx/s3`'s specs — and `@softistx/backup`'s `s3.spec.ts` and
  `@softistx/image`'s `bind-image-store.spec.ts`, through `@softistx/s3/testing` — run against a real S3 API**, one SeaweedFS per spec
  file: `weed server -s3`, from the binary `scripts/seaweedfs.ts` downloads
  into `.cache/seaweedfs`. The server is `startTestS3` in
  `packages/s3/src/testing/`, which ships; the script is a thin wrapper over
  `seaweedfsBinary` there, and CI keys the cache on
  `packages/s3/src/testing/seaweedfs.ts` (the pinned version and hashes) and
  the script. A download is checked against the SHA-256 pinned per asset. **Not MinIO** — measured 2026-09-18, `dl.min.io`
  answers `410 Gone` and the project is archived, so nothing in any repository
  should plan around it. The one exception
  is opt-in: `packages/backup/src/repository/check/minio.spec.ts` runs
  `checkS3Bucket` against MinIO's enforced rights and locks, in Docker, only
  when `BACKUP_MINIO_IMAGE` names a local image holding `minio` and `mc`; CI
  skips it. SeaweedFS with admin keys creates a missing bucket on a write, so
  that check reads before it writes. Five things about SeaweedFS were measured here and
  every one of them is a line in `src/testing/weed.ts`: `-dir` must already exist,
  or it dies; 4.47 starts an **Iceberg** catalog on a fixed 8181 and a
  **Lance** namespace on a fixed 9101, either of which kills the process when
  a second spec file starts, so both are `=0`; each service listens **twice**,
  and its gRPC port defaults to its own `+10000`, so either name it —
  `-master.port.grpc` and the three others, which is what `spawnWeed` does
  (`src/testing/weed.ts`, ports from `src/testing/ports.ts`) — or keep that neighbour free; and each bucket is a *collection*
  needing a volume,
  which the production defaults (8 volumes of 30 GB) cannot allocate — hence
  `-master.volumeSizeLimitMB=64 -volume.max=100`. **Its log goes to a file,
  never a pipe**: SeaweedFS fills a 64 KB pipe buffer in under a minute, and a
  pipe nobody drains blocks the process writing to it. **It is stopped with
  `SIGKILL`**: measured on 4.47, `weed server` takes **20 s** to exit on
  SIGTERM *or* SIGINT — 20078 / 20024 ms and 20015 / 20102 ms over two runs
  each — and **11 ms** on SIGKILL. That is a fixed grace period, not a flush,
  and the directory it writes into is removed on the next line. It was the
  whole of the suite's local slowness: `packages/s3` ran in 24.9 / 29.9 /
  29.5 s and now runs in 5.2 / 4.9 / 4.9 s, and a default 5 s hook timeout
  used to report a phantom `(fail) (unnamed) [5000ms]` that named no test.
  `@softistx/meilisearch`'s server does **not** share the defect — measured, it
  stops in 8 ms on SIGTERM — so do not copy the signal across. `weed` also
  leaves a unix socket per port it bound (`/tmp` and `tmpdir()` both: up to
  sixteen paths), so `stop()` removes every one it knows. Its glog files
  (`weed.<host>.<user>.log.*`, `weed.INFO` links) went to `$TMPDIR` outside the
  server's directory and stayed there (measured: six files after one
  start and stop), so `spawnWeed` passes `-logdir=<the server's dir>`, a global
  flag that comes before `server`; `stop()` removes the directory with them.
