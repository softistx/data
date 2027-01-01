# The build and the artifact check

## The build

Every package is built by the root `build.ts`, as `bun run ../../build.ts`:

- **JavaScript**, from `Bun.build` with `packages: 'external'` and
  `splitting: true`. A library never bundles its dependencies: a copy of
  `drizzle-orm` would give an app two `SQL` classes, and an `is()` that fails
  for one. Splitting puts what two entry points share in a chunk both
  import: without it, `@softistx/drizzle/pg` would throw its own copy of
  `NotFoundError`, which an `instanceof` against the one from
  `@softistx/drizzle` rejects.
- **Declarations**, from the same `Bun.build` with `dts: true`: one `.d.ts`
  per source file the entry points reach, type checked first against the
  package's `tsconfig.json`, their relative imports written with `.js`. No
  declaration maps. Specs and `test/` are reached by no entry point, so they
  get none. The type check and the emit are Bun's embedded TypeScript (7.1 in
  Bun 1.5.0), whatever `typescript` is installed, the Newest peers job
  included.

`dts: true` also writes experimental `.aot.ts` files, which `build.ts`
removes; `verify:artifacts` refuses a tarball holding one. Bun copies a
hand-written `.d.ts` only when the types import it, so `build.ts` copies every
one, and refuses one beside a `.ts` of the same name.

Entry points are declared under `nxgt.entrypoints`, and each one needs a
matching key in `exports` — except a `bin` target (`@softistx/mongo-backup`'s
`src/cli.ts`), which is run, not imported: it has no `exports` key, and
`verify:artifacts` runs it with `--help` instead.

- **`export * from '<external package>'` only in an entry point.** Below one,
  Bun emits a re-export of an undeclared variable, and the built file throws
  at import while `bun run build` exits 0.
- **A build that exits 0 is not evidence the artifact loads.**
  `bun run verify:artifacts` packs every package, installs the tarballs as a
  consumer does, imports every subpath in `exports`, runs every bin with
  `--help`, and rejects a manifest that would break an install: a `link:`,
  `file:` or unresolved `workspace:` in a field a consumer resolves, a
  **required** peer on no registry, a sibling range other than **exactly** the
  one its `workspace:` spec produces beside the sibling's version in the
  workspace (`workspace:^` → `^<version>`, `workspace:~` → `~<version>`,
  `workspace:*` → `<version>`), an exact pin on a sibling, or a package that is
  not MIT or ships no `LICENSE`. The sibling check is `siblings.ts`, which
  reads each source `package.json` for the spec, and it is exact rather than
  `Bun.semver.satisfies`: a lock stale within one minor packs `^0.19.0` beside
  0.19.1, which satisfies it and lets a consumer keep 0.19.0 (measured by
  setting `bun.lock`'s `@softistx/mongo` back to 0.19.0), and `satisfies` answers
  `true` for `garbage!!`, `latest` and `''`. A sibling written as a plain range
  still has to let in the version beside it. It fails
  a `files` entry the tarball holds nothing under, with
  `<package>: files lists <entry>, which the tarball does not hold` — npm
  skips such an entry without a word, and every package here lists `dist`
  and `docs`. It also fails a tarball that ships test code — a `*.spec.*`,
  a `*.test.*`, a snapshot, or a `<subject>.fixtures.*`, with
  `<package>: the tarball ships test code: <path>`. A plain `fixtures.*`
  passes: the dotted prefix is what marks the fixtures specs share. The build
  emits only what the entry points reach and no package holds any of those
  kinds today; this check is what holds that. A shipped `.aot.ts` fails the
  same way. It refuses a package whose `publishConfig` is not exactly
  `{ registry: "https://registry.npmjs.org", access: "public" }`, and one that
  is `private: true` (`accessProblems`): `scripts/publish.ts` runs `bun publish`,
  which never reads the changeset config's `access`, and a package left on
  npmjs's defaults would be published restricted. Every package is public on
  npmjs (owner, 2026-11-19), so the old `PUBLIC_PACKAGES` list and its
  private-sibling guard are gone: no package can be private, so none can depend
  on one.
  - Packages are published only by `publish.yml` (tag, release or dispatch;
    `bun run changeset:publish`, org secret `NPM_TOKEN`), to npmjs and
    nowhere else. `scripts/publish.ts` takes no flag. `release.yml` publishes
    nothing.
  And once the tarballs are installed, it reads
  every built import, the `.js` through Bun's own scanner and the `.d.ts`
  through `declarations.ts`, since a declaration file's imports are
  type-only and Bun's scanner drops those. It fails one that names a package
  the manifest does not declare in `dependencies`, `peerDependencies` or
  `optionalDependencies` (`<package>: dist/<file> imports "<specifier>"`):
  the install holds every sibling side by side, so an import of a sibling a
  package lists only as a devDependency, as every kit and bridge here lists
  its siblings for its specs, loads there and fails for a consumer who
  installs that package alone. Only literal specifiers are read. A bin's
  `#!` line is skipped first, since Bun's scanner refuses it as a syntax
  error (softistx/alxia#79). Then it reads each `.d.ts` import's types
  (`types.ts`, with `resolve-types.ts`): every package a built declaration
  file names must resolve types for a consumer, either its own or an
  `@types` package (`@scope/x` → `@types/scope__x`) in `dependencies`,
  `peerDependencies` or `optionalDependencies`, found in the install by
  Node's lookup (`<package>: dist/<file> imports "<specifier>", which ships
  no types, and @types/<name> is not declared`). Its own types are read for
  the import's subpath, close to how tsc under `bundler`, Bun's resolution,
  reads them, not by tsc itself: with `exports`, only that subpath's entry
  counts (the exact key, then the longest `*` pattern, the longer key at a
  tie), and in it only the conditions tsc matches there (`import`, `types`,
  `types@…` and `default`, in order, stopping at a `null`), never `node`,
  which only `node16` adds, nor `require` or `browser`. A target passes as
  a declaration file or TypeScript source that is there, or with a
  declaration file beside it (`.d.mts` beside `.mjs`). yargs 18 types
  `./browser` alone, so `yargs` itself fails. Without `exports`, `types`,
  `typings`, `main` or an `index.d.ts`, an extensionless path read as
  `<path>.d.ts` or `<path>/index.d.ts`; a `typesVersions` there counts as
  typed unresolved, since its ranges match the consumer's TypeScript.
  An
  `@types` left in `devDependencies` passes everything else, since the
  workspace installs it, and gives a consumer TS7016, or a silent `any`
  under `skipLibCheck`: nxgt-core's `@nxgt/shared` shipped that with
  `nodemailer` (softistx/nxgt-core#194). The runtime's own (`bun`, `bun:*`,
  Node's built-ins, `/// <reference types="node" />`) is exempt: every
  package here targets Bun and lists `@types/bun` as a devDependency only,
  as in all five repositories, so the consumer's own `@types/bun` or
  `@types/node` supplies them, and an `@types/node` dependency would pin one
  on every consumer. A package the install does not hold (an optional peer
  on no registry) is printed as `skip`, not failed. Like `imports.ts`, it
  reads `.d.ts` files only, not a `.d.mts` or `.d.cts` a build emits.
  Last, it emits the declarations of each package's
  `test/declarations/*.ts` against the install, under a
  consumer's strict settings with this repository's `@types/bun`
  (`emit.ts`): an exported value whose inferred type holds a type the entry
  does not export fails with TS2883 ("cannot be named without a reference
  to …"), and nowhere else: inside the workspace a package resolves to its
  own folder through a symlink, so tsc names the type by a relative path,
  even with the declaration build on. Each fixture is emitted twice, under
  `bundler` and under `nodenext` (beside a `{ "type": "module" }`
  `package.json`): without the `.js` on each relative import of the built
  declarations, `mongo`'s fails the second with TS2305. `image`'s fixture (`test/declarations/image.ts`) defines an image set and
  binds it to a bucket through `@softistx/image/s3`. `mongo`'s fixture (`test/declarations/mongo.ts`)
  covers the collections, a bucket, the config, a `Mongo` of one database and of two,
  `as`, `transaction` and `sync`; `redis`'s the rate limit,
  idempotency and queue, defined and bound to Bun's `RedisClient`. A builder whose
  type an app exports gets a case there. The folder is typechecked with its
  package and never built or shipped.
  `changeset:publish` runs it, so a release cannot skip it.
  `scripts/verify-artifacts.ts` only runs the stages in order and stops at
  the first that fails; each lives in `scripts/artifacts/`, one module per
  responsibility, with a spec beside each pure one: `packages.ts` reads the
  workspace, `tarball.ts` a tarball's entries, `manifest.ts` its dependency
  fields, `siblings.ts` its sibling ranges against the workspace's
  `workspace:` specs, `registry.ts` asks npm, then `stale.ts`, `install.ts`, `load.ts`,
  `classes.ts`, `imports.ts`, which `declarations.ts` serves, `types.ts`,
  which `resolve-types.ts` serves, and `emit.ts`. An unbuilt package
  stops at the first stage with
  `<package>: no dist/` and a hint to run `bun run build`: `stale.ts` checks
  the folder exists before scanning it, because `Bun.Glob().scan` throws
  `ENOENT` on a missing one (measured on bun 1.4.2).
