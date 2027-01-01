# Maintainability

## Keeping the code maintainable

These are measured limits, not taste. They exist because both packages grew
the same shape before anyone looked: `@softistx/mongo`'s `build()` reached **487
lines** and `@softistx/drizzle`'s **353**, and both have since been taken apart
the same way — the drizzle one down to **31**. The drizzle number said 321 for
longer than it was true, which is its own lesson: measure it when you touch
the file.

- **A long file of declarations is fine; a long function is not.** A type or
  an options interface earns its length in documentation —
  `mongo/src/collection/types.ts` is 618 lines and every one of them is a
  declaration with a reason. A *function* past **80 lines** is the signal.
  Keep a source file under **250** lines; when it climbs, it is almost always
  one function that grew, not a file that filled up.
- **A builder that grows becomes a context plus modules by role.** When a
  factory accumulates a closure — ten captured variables and twenty inner
  functions — extract the resolved state into a `context.ts`, and move the
  methods into modules named after what they do: `filters.ts`,
  `documents.ts`, `operations/reads.ts`, `operations/writes.ts`,
  `operations/paginate.ts`. Each takes the context as its **first
  argument**. `mongo/src/collection/` is the worked example, and the factory
  that is left (`get-collection.ts`) only assembles and proxies.
  `@softistx/drizzle`'s `pg/repository/` is the second one, done the same way and
  on purpose in a PR of its own: `create-repository.ts` fell from **419 lines
  to 103** and its `build()` from **353 to 31**, against an unchanged 113
  tests. A split like this is never made in the same PR as a behaviour
  change — the identical test count is the only evidence that nothing moved,
  and it is worthless if the tests changed too.
- **The context holds data, not closures.** This is the half of the rule that
  is easy to miss, and it was missed here first: a `createContext` that
  resolves the options *and* returns eight functions closed over them is the
  same factory one size down, and it grew straight back to 173 lines. Once
  `hasOwnId` and `parses` were on the context like every other resolved
  value, every helper became a plain function over it and the factory fell to
  **41 lines**. If a context field cannot be printed, it does not belong on
  the context. The one exception is the caller's own hooks,
  which are handed over as given: the rule is about closures the package
  builds.
- **A folder is a subject; when one holds more than one, split it.** A
  folder past a dozen source files, or one whose files need a prefix to tell
  them apart (`hook-types`, `change-types`), is several subjects. In
  `mongo/src/collection/` the root keeps what every subject shares — the
  surface (`get-collection.ts`, `types.ts`, `auto-sync.ts`), the
  `context.ts`, `filters.ts`, `documents.ts`, the reading of the strings a
  caller passes, `coerce.ts`, and the stamp-write policy `documents.ts`
  applies, `stamp-writes.ts` — and each subject has a folder whose files drop the prefix:
  - `operations/` — `reads`, `writes`, `upsert`, `paginate`;
  - `hooks/` — `types`, `sets`, `hooked`;
  - `changes/` — `types`, `events`, `subscription`, `retry`;
  - `aggregation/` — `types`, `distinct`, `group-by`, `aggregate-read`, `populate`.

  A subject imports the root, and another subject only one way: `hooks/`
  wraps `operations/writes`, so `operations/` never imports `hooks/`. Only
  `get-collection.ts` and `types.ts` reach into all of them. The one root
  import of a subject is `context.ts` → `hooks/sets`, a leaf that imports
  nothing and turns the `hooks` option into context data.
- **Specs are split by subject, not one per source file.** `@softistx/drizzle`'s
  `pg/repository/` has seven — `create-repository` for what the factory
  decides, `operations/reads`, `operations/writes`, `operations/upsert`,
  `soft-delete`, `optimistic-lock` and `actors` (which also holds the silent-update specs, as `@softistx/mongo` keeps them in `stamp-writes`) — and a spec file is not
  free: it opens a database of its own. Measured, `createTestDb` costs
  0.8-2.0 s cold and far less warm, so two more files cost **+0.5 s**; the
  three the parity with `@softistx/mongo` added, with their 33 tests (and one
  more in `columns.spec`), took the suite from **9.1-10.1 s** to
  **11.9-13.3 s** over five runs; `@softistx/s3` was left whole because the same measurement
  came back at **+13 s** on a 5 s suite, one SeaweedFS per file — before
  `stop()` took SeaweedFS down with `SIGKILL`. Its second server file,
  `operations/presign-post.spec.ts`, measured the cost again: the suite went
  from **9.1 s** to **10.5-15.4 s** over five runs, 2.1 s of it the expiry
  spec's own wait, against a file that would have taken `bind-bucket.spec.ts`
  past 850 lines. Measure before splitting, and say the number. Today (2026-10-15, 11 files,
  157 tests, 1-min load 4-5) `packages/s3` takes **57 s** (82 s before
  `test-s3.spec.ts` shared one server across the four specs that only need one
  running), 36 s of it `test-s3.spec.ts` alone: 15 specs, most starting a
  SeaweedFS of their own, about 3.7 s each. `collection/` has
  fourteen, beside the code they test: `id`, `coerce`, `upsert`,
  `optimistic-lock`, `soft-delete`, `stamp-writes`, `driver-methods`,
  `auto-sync` and the general one at the root,
  `operations/paginate`, `hooks/hooks`, `changes/changes`,
  `changes/subscription` and `aggregation/aggregation`. Beside `collection/`,
  `connection/connect` covers `connectMongo` and `connection/ping-lost` the ping after the server is lost (about 3 s of the suite), `migrations/` has three:
  `plan` (the list against the records, no server), `migrate` and `lock`, and
  `gridfs/` has three: `define-bucket` and `serve` (no server) and `gridfs`
  (everything against one). A refactor that moves code must leave them untouched —
  if a spec has to change, the refactor changed behaviour.
- **A deduplicating write elects on the server, never on a rule each caller
  works out for itself.** `putOnce` in `@softistx/mongo/gridfs` is the worked
  example, and the reason is measured: the copies collide on the unique
  `{ files_id, n }` index and then on `_id`, because the bytes decide the id.
  An order every caller computes the same way — `(uploadDate, _id)` — cannot
  do it, whatever the key: a document is not visible when it is written but
  when it is committed, so the copy that is first by any client-side key can
  be the last one anybody can see, and every caller then finds itself first.
  That was a released defect, not a theory. It follows that `putOnce` creates
  the bucket's indexes itself whatever `autoSync` says, that `drop()` forgets
  the memo of having created them, and that **no call removes a `files`
  document it did not write** — a caller takes back only the chunks whose
  `_id` it wrote.
- **A public method that refuses something must have a `@ts-expect-error`
  case** in `test/types/`. Type safety is what the compiler rejects, not what
  the README claims: when this was last measured on `@softistx/mongo`, **seven of
  twelve** plausible mistakes still compiled.
- **Never factor across packages.** Layering comes first; a near-copy goes in
  the table in `duplication.md` instead, with what makes the two diverge.
- **Refactoring is its own pull request**, with a `chore:` commit and a patch
  changeset that says plainly that nothing public moved. The proof is that
  the test counts are identical on both sides of it.
- **The `code-reviewer` agent** checks all of this. It comes from the shared
  `nxgt-review` plugin (marketplace `nxgt-core`), and reviews against this
  file and its reference for this repository,
  `plugins/nxgt-review/references/nxgt-data.md` in `softistx/nxgt-core`. It
  reads and reports; it does not edit. Run it before opening a pull request
  (skill `review-before-a-pr`), and `documentation-auditor` (plugin
  `nxgt-docs`) beside it when a public surface changed. A rule changed here
  is changed in that reference too.
