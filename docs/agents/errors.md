# Errors, messages and warnings

- **Which base class, and whether a refusal gets a code.** Two questions, and
  they are answered separately.
  - *A code, or a bare `TypeError`?* A refusal at **definition or wiring
    time** — `defineCache('')`, `defineBucket({})`, a table with no primary
    key — stays a bare
    `TypeError`: it cannot come from a request, and no handler should answer
    it. A refusal at **call time, on a value that could have come from a
    request** — a `where`, an `orderBy`, an `acl`, an `expiresIn` — carries a
    class with a `code`, so a handler answers 400 without matching message
    text.
    A connect with conflicting options for a shared URI is a deliberate
    exception the other way: it carries `URI_CONFLICT` (a `RedisError` in
    `@softistx/redis`, a `UriConflictError` in `@softistx/mongo`), because
    consumers detect it by class or code; it shipped as a 0.x minor with a
    migration note.
    `WriteStageError`, in `@softistx/mongo`, is one too: `aggregateRead`'s refusal
    of a `$out`, a `$merge` or a stage it cannot read carries `WRITE_STAGE`,
    because the pipeline can come from a request and a handler answers 400 by
    code.
    `WiringError`, in `@softistx/mongo`, is another deliberate exception: almost every
    one of its refusals is wiring-time, and it still gives them codes, because
    it has eight distinct ones and a start-up script wants to tell them apart. The
    rule underneath is **a handful of refusals can be told apart by their
    sentence; a dozen cannot**.
  - *Extend `Error` or `TypeError`?* Extend whichever class the refusals it
    replaces already threw, so no consumer's `catch` stops working.
    `WiringError` and `ArgumentError` replaced bare `TypeError`s, so they extend
    `TypeError`; `DataError`, `RedisError` and `S3Error` never replaced one,
    so they extend `Error`. A class that extends `TypeError` must be tested
    for **before** any `TypeError` branch in a handler, and its docs say so.
    `RedisError`, `UriConflictError` for `URI_CONFLICT` and `@softistx/image`'s
    `ImageError` with `INVALID_OPTIONS` (a bad `renderImage` size, `quality` or
    limit, which was a `TypeError`: a handler answers every `ImageError` with a
    4xx, so a 500 for a bad option was the bug) are a deliberate exception to
    "extend the class the refusal replaces": accepted as a minor with a
    migration note, so an `instanceof TypeError` catch stops matching those
    cases.
  - `@softistx/mongo` has **no** `ArgumentError`: a refused argument to a
    collection method there is a bare `TypeError`, and
    `packages/mongo/docs/guide/errors.md` says so outright, because an
    application on both it and `@softistx/drizzle` gets a code for one and message
    text for the other. The **wiring's** refusals are the one place it has a
    code: `defineMongo`, `openMongo` and the rest of `src/wiring/` throw a
    `WiringError`, a `TypeError` with a `code`, and that guide says it too.
    One of them is call-time: `mongo.database(name)` takes a tenant's name,
    which can come from a request, so its refusal has a code of its own,
    `DATABASE_NAME`, whose message never repeats the value.
- **A message names what failed, not only what was wrong.** Every one of these
  packages has several calls that take options under the same names — `page`,
  `pageSize`, `limit`, `after` — so `limit must be an integer of at least 1`
  is true and useless: a log line holding it says which of an application's
  listings produced it never. A refusal names the call and the thing it was
  on, and it names the call **a consumer wrote**, not the function behind
  it: `paginate on "uploads": limit must be…` for a bucket's listing, whose
  internal function is `paginateFiles`,
  `Invalid cursor in paginateByCursor on "posts": …`,
  `Chunk 4 of file 6721… in "uploads" holds a string where its bytes should
  be`. Where a message is what a consumer searches for, the searchable lead
  stays in front and the call is named after it. A helper that several calls
  share takes an optional trailing `where` rather than being copied per call.
- **A message reports a shape, never a value.** A transform's return, a
  chunk's `data`, an option off a request body: say `a string`, `an array`,
  `no data field`. The value came from somewhere this package does not
  control and can hold anything the documents held.
- **`process.emitWarning` is the one warning channel.** Nothing here logs on
  its own account. A `bin` target (`@softistx/mongo-backup`'s `src/cli.ts`)
  writes to the console, since that is its output; elsewhere in
  `packages/*/src`, the one `console.error` is `@softistx/redis`'s
  default `onError` (of `subscribe` and of `createRawSubscriber`) and the default `onConnectionError` of `subscribe` (one shared function), which are callbacks the caller replaces — a message that
  would otherwise end the process, not a package deciding to write. A
  package that has something to say and nothing to refuse — a GridFS bucket
  whose missing index makes every read a collection scan — emits one
  `process` warning with a `code` of its own (`NxgtGridFSMissingIndex`), once
  per subject for the life of the process. It is the one channel every
  application already has, it can be listened to with `process.on('warning')`
  or silenced, and it commits nobody to a logger. Measured on bun 1.4.2: a
  listener receives it *and* Bun prints it, unlike Node, where a listener
  replaces the default print. A warning never throws and never delays the
  call it is about: probe beside the work, not in front of it, and forget a
  probe that failed so the next call tries again. The memo is a module-level
  `Set` keyed by the subject's own name — `<database>:<bucket>` — and it has
  no reset: a suite that wants to observe the warning binds a bucket of its
  own rather than clearing the memo, because a reset exported for the tests
  is a reset an application can call, and the promise is once per process.
