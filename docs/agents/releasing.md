# Releasing

## Releasing

Changesets, with independent versions. `bun changeset` describes a change.
Merging to `develop` opens a "Version packages" PR, and merging that PR
only bumps versions and publishes nothing (`release.yml` opens the Version PR
and never publishes). The release owner then tags from an up-to-date `develop`
(`bunx changeset tag && git push --follow-tags`), which runs `publish.yml`:
the one workflow that publishes every package, to npmjs.

- **A change under `packages/` needs a changeset.** CI runs
  `changeset:status`, except on `changeset-release/develop`. A change that
  reaches a consumer takes one naming the package; a change that cannot —
  a spec, a comment, anything the build does not emit and `files`
  does not ship — takes `bun changeset --empty`, which says in words why
  nothing is published. Measured on changesets 3.0.3: the gate is that *some*
  changeset was added on the branch, not that one names the changed package.
- **`bun publish`, not `changeset publish`.** `scripts/publish.ts` publishes in
  dependency order and skips versions already on the registry. It still
  writes the `git-tag` events of `$CHANGESETS_OUTPUT` for a manual run, which no
  workflow reads any more. An error on one package counts it as failed and the
  run goes on; a package whose dependency failed in the run is skipped and
  counted as failed.
- **A transient npmjs failure is retried** (#460): "Failed to save packument", a
  5xx or 429 status, or a dropped or refused connection (Node and Bun error
  names) gets 3 attempts in all (waits of 10 s and 30 s,
  `scripts/publish/retry.ts`). Before each retry the registry is asked
  again (once more after the last attempt), so a publish that landed counts as
  published. A 401, 403, 404 or 409 is never retried, whatever digits a
  version or a file count adds.
- **A version another run sent first is a skip.** Several tag runs of one
  commit can publish a version before npm lists it. The E409 "previously
  staged version" answer and the 403 "You cannot publish over the previously
  published versions" one count as up to date (`publishVerdict`, no tag). The
  wording is required: a 403 for a missing right still fails.
- **One registry: public npmjs** (owner, 2026-11-19). Every package installs
  with a plain `bun add`: no `bunfig.toml`, no `.npmrc`, no token, and this
  repository has no `bunfig.toml` any more. `publish.yml` publishes with the org
  secret `NPM_TOKEN` and holds no other token (`release.yml`, `ci.yml` and
  `nightly.yml` need none). Nothing is published to npm.softistx.com or to
  GitHub Packages, and an app sets no `@softistx` scope in its `bunfig.toml`.
- **One tarball per package** (#444): `scripts/publish.ts` runs `bun pm pack` once
  into a temp directory and `bun publish <tarball> --registry=<url>` sends that
  file, then deletes it.
  Two packs of one version differ in mtimes and file order, hence in sha512,
  which broke lockfiles while a version lived on two registries. After a
  publish the script compares the tarball's sha512 with npmjs's
  `dist.integrity`: a difference is a warning, never a failure. A version
  already on npmjs is not packed, and a version another run sent first is not
  compared (its pack differs by mtime). `isPublished` reads the package
  document and skips the version: a 404 means not published, a 401 or 403
  throws. The throwaway bunfig reads `NPM_TOKEN` from the environment, nothing
  on disk. No npm environment; `release.yml` holds no publish token.
- **Workflows run on the org variable's runner**:
  `${{ fromJSON(vars.CI_RUNNER_LIBS || '"ubuntu-latest"') }}`, JSON, quotes
  included, `ubuntu-latest` when unset. The jobs start their own servers (a
  Meilisearch, a SeaweedFS, a Redis and a mongod binary, cached and downloaded
  by the specs), so they need nothing from the runner, and the setup action
  installs Node 24 because the self-hosted runners carry Node 18.
- **After the first publish**, check
  `npm view @softistx/<name> dist.integrity` answers for each of the ten
  packages and that it is public (`npm access get status @softistx/<name>`).
- **The release PR needs the repository's switch.** Settings → Actions →
  General → Workflow permissions: *Read and write*, plus *Allow GitHub Actions
  to create and approve pull requests*. To check it:
  `gh api /repos/softistx/data/actions/permissions/workflow`.
- **Siblings are depended on by `workspace:^`, never `workspace:*`.** What
  `workspace:^` becomes in a published manifest is read from **`bun.lock`**,
  not from the sibling's `package.json` — measured: `@softistx/mongo-meilisearch`
  0.1.0 went out with a peer on `@softistx/mongo` `^0.10.0` while the workspace
  held 0.11.0, because `changeset version` bumps manifests and leaves the
  lockfile alone. `changeset:version` therefore ends with
  `bun install --lockfile-only`, and a stale `bun.lock` in a release is a bug,
  not noise: `verify:artifacts` refuses any packed sibling range other than
  the one the spec produces, so a release cannot carry one.
- **A new `@softistx/*` or `@nxgt/*` release is found by a schedule, not by memory.** The
  packages from outside this repository are `examples/hono-api`'s
  `@softistx/openapi-codegen` and `@softistx/openapi-hono`, from nxgt-http, and the
  example's specs run only the versions `bun.lock` holds. `bun run
  nxgt:outdated` (`scripts/check-nxgt-versions.ts`, spec'd beside it) lists
  every `@softistx/*` or `@nxgt/*` devDependency of a workspace — `packages/*` and
  `examples/*`, whose globs must be `<folder>/*` or it exits 2 — that is not
  a sibling and whose locked version is behind npm's `latest`; a private
  workspace's `dependencies` count as devDependencies, since nobody installs
  it. Exit 0 when all are current, 1 when something is behind, 2
  when the registry did not answer, which is never read as "current". The
  `owner packages versions` workflow runs it every Monday and on `workflow_dispatch`;
  something behind opens the issue *@softistx/\* and @nxgt/\* devDependencies behind npm
  latest*, or updates the one open, and fails the run, and a later run with
  nothing behind closes it. The bump is a pull request like any other: the
  devDependency and `bun.lock` in one commit, and the example's `typecheck`
  and `test` run. A bump confined to `examples/` needs no changeset — the
  example is private and `changeset status` passes without one. Not
  Dependabot: its Bun updater reads `bun.lock` up to `lockfileVersion` 1,
  and this one, from Bun 1.4.2, is 2.
- **`typescript` is a peer, `^6.0.3 || ^7.0.0`, in every package**, as in nxgt-core
  and nxgt-http; do not raise it in one package alone.
- **Every package is published, public, to npmjs** and only there (owner,
  2026-11-19). Never `private: true`.
- **Every package is MIT**, `"license": "MIT"`, with `LICENSE` in its `files`
  and a copy of the root `LICENSE` in its directory. A new package copies it.
