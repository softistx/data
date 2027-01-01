# CI

- **CI stays light** (owner, 2026-11-05): a pull request runs ONE job, `CI`
  (`ci.yml`): Biome, build (every package, a few seconds), the selection,
  type checking, tests and `verify:artifacts`, then the changeset check. The
  selection is `scripts/affected.ts --since=origin/<base>` (spec beside it,
  base passed through `env`, never `${{ }}` inside a `run`): the members
  (packages and examples) holding a changed file, plus every member that needs
  one of them, transitively. A file outside `packages/` and `examples/` that can
  change any result (`bun.lock`, root manifests, tsconfigs, `biome.json`,
  `build.ts`, `.github/`, `scripts/`), or a path under them no
  member owns, selects every member; docs, changesets and root notes select
  none. Type checking and tests run the selected members only, in the order
  `waves()` gives, then `bun test ./scripts/`. Each server starts only when a
  selected member needs it, and `affected.ts --github-output` says which:
  `mongo` (a `mongodb-memory-server` in its `src` or `test`), `meilisearch`,
  `seaweedfs` and `redis` (its `test` script runs `scripts/meilisearch.ts`,
  `seaweedfs.ts` or `redis.ts`), and `packages`, the count of selected
  packages. The job restores each server's cache and builds the Redis only on
  its flag. `@softistx/drizzle` runs on PGlite: there is no PostgreSQL service
  and Docker is not needed. `verify:artifacts` runs in the job whenever a
  package is selected. The job's name stays `CI` (branch protection).
  The Bun install cache is keyed on `bun.lock` (`.github/actions/setup`).
  **`nightly.yml`** (07:23 UTC on `develop`, plus `workflow_dispatch`) takes
  what the pull request no longer runs: `Full` (every member's tests,
  `verify:artifacts`) and `Newest peers`. It has `permissions: contents: read`,
  and an `Alert` job that opens or updates one "Nightly run failed" issue on a
  scheduled red run and closes it on the next green one. **`Full` is the job
  that warms develop's caches for the pull requests**: nothing runs on a push
  to `develop`, and a cache a pull request writes is scoped to its own
  `refs/pull/<N>/merge`, so the Bun, mongod, Meilisearch, SeaweedFS and Redis
  caches `Full` saves are the ones a pull request restores. `Newest peers`
  installs outside the lock, so it only restores (`save-cache: 'false'` for
  Bun, `actions/cache/restore` for the servers) and never saves. A red nightly
  run is read, not required. A lock-bump or peer-range change that needs the
  matrix before its merge runs it on the branch: `gh workflow run nightly.yml
  --ref <branch>`.
- **Build before typecheck and tests.** CI builds first. `bun run build`,
  `typecheck` and `test` run the packages through `scripts/workspace.ts`,
  alxia's, which starts a package only once every sibling it names in any
  dependency field has finished, and the ones of one wave in parallel:
  `bun run --filter` started dependents beside their dependencies on a clean
  checkout in alxia. Three waves here (measured with `waves()`): the standalone packages
  (`@softistx/s3` among them), then the two bridges, `@softistx/backup` and
  `@softistx/image` (after `@softistx/s3`: the peer of its `/s3` subpath, and its
  specs), then `@softistx/mongo-backup` and `@softistx/postgres-backup` (after `@softistx/backup`). The examples run after them, with
  `--filter './examples/*'`.
- **The nightly "Newest peers" job tests the other end of every peer range.** The
  pull request job runs the lockfile: the exact version each package pins as a
  devDependency, the oldest its range accepts. `scripts/newest-peers.ts`,
  after alxia's, rewrites every manifest that installs a peer to the
  newest end of the range: the last alternative of an `a || b` range, as
  in alxia, or else the range itself — `mongodb` `>=7.6.0 <9`, `zod`
  `>=4.6.5 <5`, `meilisearch` `>=0.62.0 <1`, `drizzle-orm`
  `>=1.0.0-rc.4 <2`, `typescript` `^6.0.3 || ^7.0.0`. The job then deletes `bun.lock`,
  whose versions satisfy those ranges, installs, and builds, typechecks,
  tests and verifies the artifacts. Every manifest gets the same range: the
  packages', the examples' (including their `dependencies`) and the root's
  `devDependencies` and `overrides`. One range is one version in the tree,
  and two `mongodb`s would be two `ObjectId` classes. A peer that nobody
  installs fails the script, and so do two packages that disagree on a
  range. The job is informational, as alxia's is: an upstream release can
  turn it red with no change here, so read it, and do not make it a
  required check.
- **Floating promises are linted by Bun**, the one rule Biome has no
  equivalent of: `bun run lint:promises` (`bun lint` with every rule off but
  `@typescript-eslint/no-floating-promises`, which reads types), run by CI
  after the build, since a sibling's types come from its `dist/`, and by
  `bun run lint` beside `biome lint`. A deliberate fire-and-forget takes
  `void`. `**/test/types/**` is left out: those files are compiled and never
  run, and they call async methods only to assert on their types.
- **CI lints with the Biome `bun.lock` resolved**: `bunx biome ci`, the
  version `bun run check` runs locally, and the one `biome.json`'s `$schema`
  names. Not `biomejs/setup-biome` with `latest`, which linted
  CI with a newer Biome than anyone ran locally. Raising Biome is a lock bump
  that moves the `$schema` with it: 2.5.15 today, as alxia's. `biome.json`
  is alxia's too. Beyond the recommended rules it turns
  `noConfusingVoidType` off — a before hook returns
  `Awaitable<Args | undefined | void>`, the one shape that accepts a hook
  declared elsewhere and passed by name, measured, in `@softistx/mongo`'s
  `collection/hooks/types.ts` — `useLiteralKeys` off, since it would turn the
  bracket reads `noPropertyAccessFromIndexSignature` asks for back into dots,
  and `noBannedTypes` up to an error; the two `{}` that mean "adds no field"
  in `@softistx/mongo`'s `definition/stamps.ts` carry their own `biome-ignore`.
- **Every job has a `timeout-minutes`**, sized at two to three times the
  slowest run measured: 25 for CI (the worst case, every member with cold
  caches, measured at 7½ minutes on the laptop and put at 2.5 times that on the
  CPU-capped self-hosted runner), 30 for the nightly jobs
  (the whole workspace, which the old per-PR job ran in 6½ to 9¾ minutes over
  60 runs up to 2026-09-27), and 20 for the release, whose took 3 to 7. Past it a run is
  hung, and the six-hour default holds the runner for nothing; the weekly
  `owner packages versions` job has 5, as nxgt-janus's does. `ci.yml` has
  a `concurrency` group, nxgt-janus's: a pull request's new push cancels its
  run in progress. CI runs on pull requests only (owner's rule of
  2026-11-02), so the nightly `Full` job warms the caches. The release has no cancelling group, since a publish killed half-way
  is worse than one waited on.
