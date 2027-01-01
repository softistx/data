# TypeScript

## TypeScript

`tsconfig.base.json` is alxia's: the owner chose one skeleton for alxia,
nxgt-http and nxgt-data on 2026-10-02, the strictest of the three. It is
strict past `strict` — `exactOptionalPropertyTypes`,
`noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`,
`noImplicitAny`, `noImplicitOverride`, `noImplicitReturns`,
`noUnusedLocals`, `noUnusedParameters`, `useDefineForClassFields` — and has
no `allowJs`, no decorators and no `strictPropertyInitialization: false`:
nothing here is JavaScript or uses a decorator. An application's own
tsconfig may hold any of these, so the published declarations must compile
under all of them; a package's `tsconfig.json` turns no check on or off.

`bun check` is the typechecker (Bun 1.5.0), for the packages, `scripts/` and
the examples: on each of them it gives `tsc`'s clean result, and on each
package and example the same planted error. `packages/mongo` alone keeps
`tsc`: `bun check` refuses assignments in `test/types` that `tsc` accepts,
and its `tsconfig.json` names the errors.

- **Always `bun check --no-script`.** The root and the examples have a `check`
  script (Biome), and a plain `bun check` runs that script instead: it exits
  0 over a type error.
- **It checks with Bun's own TypeScript (7.1), not the installed one.** The
  Newest peers job therefore still checks our code against the newest
  drizzle-orm, meilisearch, mongodb and zod types, but tries a newer
  `typescript` only in `packages/mongo` and in `verify:artifacts`, which runs
  the consumer's own `tsc` over the published declarations.

- **A key off an index signature is read with brackets**: `env['PORT']`,
  `document['_id']`, `options['withDeleted']`. That is what
  `noPropertyAccessFromIndexSignature` asks for, and why Biome's
  `useLiteralKeys` is off.
- **An option a caller is likely to hold as a maybe-missing value, and whose
  `undefined` the package treats as left out, is typed `?: T | undefined`**,
  so a caller under `exactOptionalPropertyTypes` can pass it as it is. So far:
  `page`, `pageSize`, `withDeleted`, `count`'s `limit`, `@softistx/mongo`'s `cursorScope`, a collection's and a bucket's `session`,
  `startAfter`, a file listing's `after`, a bucket's `contentType`, a
  presigned URL's `expiresIn`, `@softistx/s3`'s `timeoutMs`, `@softistx/redis`'s wiring `prefix` and raw cache `ttlMs`, `@softistx/meilisearch`'s
  `settings`, `dryRun` and `wait`, a patch's fields in `@softistx/mongo`, and the
  key in `@softistx/drizzle`'s patch, which is dropped. The other options are
  still `?: T`, stricter than the run time; widen one when it is met. One the
  run time refuses stays `?: never`, which that setting then refuses at
  compile time too: `@softistx/mongo`'s `_id`. A third party's options, the
  driver's or Bun's, are given only the keys that have a value
  (`session ? { session } : {}`), and `@softistx/mongo`'s README has that as a
  trap.
- **`useDefineForClassFields` is an emit setting, not a check**: `Bun.build`
  reads it, so a class field is defined as JavaScript defines it, an own
  property from construction, in declaration order. A field the constructor
  sets only sometimes is written `declare` — `GuardError.retryAfter` — or it
  would be there as `undefined` when it was not given.
- **What a type does without `exactOptionalPropertyTypes`**, as most
  consumers compile, is pinned apart: `packages/mongo/test/types/without-exact/`
  holds the `_id: undefined` gap, under a tsconfig of its own that turns the
  setting off, and the package's `typecheck` runs it after the strict one.
  It is the one place a flag is looser, and only for that pin.
- `scripts/tsconfig.json` relaxes two, as alxia's does:
  `noPropertyAccessFromIndexSignature` and `exactOptionalPropertyTypes`. The
  repository scripts read manifests and the environment, whose keys are
  open, and are copied from nxgt-http as they are.
