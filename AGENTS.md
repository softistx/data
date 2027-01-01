# AGENTS.md

Instructions for any coding agent working in `data`.

This file holds what every task needs. The rest is in `docs/agents/`, one file per topic (table at the end): read the
file a row names before the work it covers.

## The repository

The `@softistx/*` data-access packages, all public on npmjs only, MIT, built
and tested with Bun. A Bun workspace:

- `packages/*`: `drizzle`, `mongo`, `meilisearch`, `redis`, `s3`, `image`,
  `scan`, `backup`, `mongo-backup`, `postgres-backup`, and the two bridges
  `mongo-meilisearch` and `drizzle-meilisearch`. What each one does:
  `docs/agents/packages.md`, one table row per package: read the row you need.
- `examples/*`: private applications (`hono-api`, `mongo-backup-job`,
  `queue-mails`). They are typechecked and tested like the packages.
- `plugins/nxgt-data/`: the app-facing Claude Code plugin.
- `scripts/`: repository scripts, TypeScript run by Bun.

## Layering

- Every package is standalone: it wraps a library, taken as a peer, and depends
  on no sibling. The exceptions are the two bridges, `@softistx/backup`'s
  devDependency on `@softistx/s3` (specs), `@softistx/image`'s optional peer
  for its `/s3` subpath, and the backup adapters' peer on `@softistx/backup`
  (`docs/agents/layering.md`).
- The dependency graph has no cycle, devDependencies included.
- Siblings are depended on by `workspace:^`.
- Code two packages need is a near-copy recorded in
  `docs/agents/duplication.md`: a fix in one copy is made in the others.
- A library is external to its build (`packages: 'external'`). Entry points are
  declared under `nxgt.entrypoints`, each with a key in `exports`.

## Rules every change follows

- Specs sit next to the code they test; folders are organised by role.
- A function past 80 lines is split; a source file stays under 250.
- `define*` describes and touches nothing, `get*`/`bind*`/`create*` do no I/O,
  `connect*`/`open*` reach the server.
- Each package keeps its own errors. A refusal names the call and what it was
  on, and reports a shape, never a value.
- Something to say and nothing to refuse goes to `process.emitWarning`.
- A public method that refuses something has a `@ts-expect-error` case in
  `test/types/`.

## Commands

```sh
bun run build            # first: siblings' types and specs come from dist/
bun run typecheck        # bun check
bun run test             # all suites; prefer one package's `bun run test`
bunx biome ci            # as CI; `./node_modules/.bin/biome check --write` fixes
bun run lint             # biome lint and the floating-promise rule
bun run verify:artifacts # packs and installs as a consumer does
bun run plugins:index    # after a package manifest or a docs/ page changed
```

## Traps

- Typecheck with `bun check --no-script`: the root and the examples have a
  `check` script (Biome), so a plain `bun check` exits 0 over a type error.
  `packages/mongo` keeps `tsc`.
- A build that exits 0 is not evidence the artifact loads: `verify:artifacts` is.
- `export * from '<external package>'` goes in an entry point only; below one,
  the built file throws at import.
- A spec takes a promise's rejection where the promise is made (`rejection` in
  `test/rejection.ts`), never `expect(promise).rejects`.
- Specs run against real servers (PGlite, mongod, Meilisearch, Redis,
  SeaweedFS), downloaded or compiled on first use. On a loaded machine the
  suites fail together: run the packages one at a time before reading a
  regression.
- `bun test ./scripts/` needs its `./`: `bun test scripts` is a substring filter.
- Imports carry no extension.

## Releasing

- Changesets, independent versions. Every change under `packages/` needs one:
  `bun changeset`, or `bun changeset --empty` when nothing reaches a consumer.
- Publishing is `publish.yml`, from a tag, to public npmjs. `release.yml` only
  opens the Version PR.
- A PR that changes a public surface (API, export, peer, error, trap) updates
  the package's docs and `plugins/nxgt-data/` in the same PR.
- A README is the package page, and never names a private application.
- A refactor is its own pull request (`chore:`, patch), with identical test
  counts on both sides.

## You touch X, read Y

| You touch | Read in `docs/agents/` |
| --- | --- |
| a package's purpose or behaviour, a new package or example | `packages.md` |
| a dependency between packages, a peer range, a new subpath, dialect or bridge | `layering.md` |
| the `/testing` subpaths, the Redis client, the guards' dependencies | `peers-and-subpaths.md` |
| `build.ts`, `exports`, `nxgt.entrypoints`, `scripts/artifacts/`, a `verify:artifacts` failure | `build-and-artifacts.md` |
| `.github/`, the CI selection, the nightly jobs, Biome or floating-promise settings | `ci.md` |
| a tsconfig, an optional or index-signature type, a class field, a type error only consumers see | `typescript.md` |
| any spec or type test, a flaky or timing-out suite | `testing.md` |
| a spec of `meilisearch`, `mongo`, `mongo-backup`, `postgres-backup` or a bridge | `testing-mongo-and-search.md` |
| a spec of `redis` (cache, rate limit, idempotency, queue) | `testing-redis.md` |
| a spec of `s3`, or one that starts SeaweedFS | `testing-s3.md` |
| a changeset, `scripts/publish*`, a release, a new package's first publish | `releasing.md` |
| code that exists in two packages or two repositories, a `test/` helper copy | `duplication.md` |
| a factory, a function past 80 lines, a file past 250, a folder split, a refactor | `maintainability.md` |
| a public name or verb, a README, the app-facing plugin | `conventions.md` |
| an error class or code, a thrown message, a warning or log | `errors.md` |
| the mongo migration lock or lease, Meilisearch settings tasks | `server-behaviour.md` |
