# @softistx/mongo

## 0.38.1

### Patch Changes

- [#561](https://github.com/softistx/data/pull/561) [`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change.

## 0.38.0

### Minor Changes

- [#552](https://github.com/softistx/data/pull/552) [`5bf5344`](https://github.com/softistx/data/commit/5bf53445a472547f813e97fbb18d7887b3abd740) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `count` takes a `limit`, on a collection and on a scoped one:
  `count(filter, { limit: 100 })` stops at 100 matches, enough for a "99+"
  badge. It is a whole number of at least 1, otherwise a `RangeError`; without
  it every match is counted. New type: `CountOptions`.

## 0.37.0

### Minor Changes

- [#550](https://github.com/softistx/data/pull/550) [`78155be`](https://github.com/softistx/data/commit/78155bee3fc786738c3edb34ebeff9876fe8b493) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `searchKey` (and so `searchWords`, `searchText` and `searchFilter`) folds the letters Unicode does not decompose, as `raw` mode already did: `đ`/`ð` become `d`, `ø` `o`, `ł` `l`, `ħ` `h`, `ŧ` `t`, the dotless `ı` `i`, and `ƀ`, `ȼ`, `ǥ`, `ŀ`, `ŉ`, `ſ`, `ƶ` their base letter. `duc` now finds `Đức`.
  
  **Migration: stored keys change.** Recompute every stored `searchWords`, `searchText` or `searchKey` value whose source text holds one of these letters. Until you do, a typed `đ` is folded to `d` and no longer matches an old stored `đ`. A unique index on such a key can refuse the recompute when two texts differed only by one of these letters. See "Recompute stored fields" in `docs/guide/text-search.md`.

## 0.36.3

### Patch Changes

- [#524](https://github.com/softistx/data/pull/524) [`b86a104`](https://github.com/softistx/data/commit/b86a104bd3bd1d5a10ee60bd643f7e2a7cce936f) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Documentation: a field with a default is not filled when a document is read. A
  document stored before the field was added comes back without it; the README,
  the collections guide and the troubleshooting page say so and show the two ways
  to handle it. No behaviour changes.

## 0.36.2

### Patch Changes

- [#521](https://github.com/softistx/data/pull/521) [`55394b1`](https://github.com/softistx/data/commit/55394b121fcafec68ec6f4bf18bcd3a76f43a975) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `sync` no longer drops and rebuilds, on every run, an index that names no
  collation on a collection with a default one: the server gives the index that
  collation, and it is now compared with it. Changing such an index between
  `collation: { locale: 'simple' }` and no collation is now seen as the change it
  is. `indexMatches` and `diffIndexes` take the collection's default collation as
  an optional third argument.

## 0.36.1

### Patch Changes

- [#518](https://github.com/softistx/data/pull/518) [`4fff702`](https://github.com/softistx/data/commit/4fff70244d2e37807465573b6a317fcfaee885fe) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `sync` no longer drops and rebuilds an unchanged text or `2dsphere` index on
  every run. The server reads them back rewritten (`_fts` / `_ftsx` and
  `weights` for a text index, plus the versions and language options it fills
  in), and both sides are now compared in that form. A real change still rebuilds
  the index. `normalizeIndex` returns a text index in the server's form.

## 0.36.0

### Minor Changes

- [#515](https://github.com/softistx/data/pull/515) [`042e6cf`](https://github.com/softistx/data/commit/042e6cff5c47591eefc4655c114f87ce22d7895e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Support the MongoDB Node driver 8: the `mongodb` peer is now `>=7.6.0 <9`.
  Driver 7 (from 7.6) keeps working.
  
  A GridFS bucket's `syncIndexes()` under a session now creates its indexes with
  `createIndexes`: with `createIndex`, driver 8 would have sent the session as
  part of the index.
  
  On driver 8, two things change for your own code: `createIndexes` sends every
  index option to the server, so a misspelt one in `defineCollection`'s
  `indexes`, ignored before, is now refused; and `bson` 7 values are rejected
  with `BSONVersionError`, so import `ObjectId` and the like from `mongodb`.

## 0.35.4

### Patch Changes

- [#512](https://github.com/softistx/data/pull/512) [`a7c981c`](https://github.com/softistx/data/commit/a7c981c45ca578ef14a1ab1df3fea81ddf8b1761) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `searchFilter` in `raw` mode, and `foldedPattern`, find a text stored composed
  (NFC) by its own spelling: Cyrillic `й` and `ё`, voiced kana, Hangul, Greek,
  Devanagari vowel signs and the `ﬁ`, `ﬂ`, `ĳ` ligatures were missed. Accents
  fold both ways in every script, so `и` now finds `й` and `е` finds `ё`, as
  `words` and `text` modes already did. Only the pattern changes: no stored value
  to rebuild.

## 0.35.3

### Patch Changes

- [#508](https://github.com/softistx/data/pull/508) [`509ae0c`](https://github.com/softistx/data/commit/509ae0cebc978c27373a5e496a4a7367430bb5ce) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `foldedPattern` (and `searchFilter` in `raw` mode) now finds letters with stacked diacritics (`nguyen` finds `Nguyễn`, `viet` finds `Việt`) and letters with no decomposition (`duc` finds `Đức`, `soren` finds `Søren`, `lodz` finds `Łódź`), typed either way. The letter classes are read from Unicode data instead of a hand-written list.

## 0.35.2

### Patch Changes

- [#505](https://github.com/softistx/data/pull/505) [`1c7e1da`](https://github.com/softistx/data/commit/1c7e1da6471118cae3f13309067d684a9c1577f9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `searchFilter` in `raw` mode, and `foldedPattern`, now match text stored decomposed (NFD, as macOS file names often are) as well as composed (NFC) text: combining marks between two letters are skipped. There is nothing to change in an app; a workaround that normalised stored text for this can stay or go.

## 0.35.1

### Patch Changes

- [#502](https://github.com/softistx/data/pull/502) [`4661508`](https://github.com/softistx/data/commit/466150877dc90f8b95d3f29b0d63630161b29a26) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `aggregate()` on a session-bound collection (`withSession`, a transaction) now
  runs in that session, so it sees the transaction's own writes. Before, it read
  outside the transaction unless `{ session }` was passed. A `session` given in
  the call still wins, and `raw.aggregate` is unchanged. A `$out` or `$merge`
  pipeline on a collection bound to a transaction is now refused by MongoDB; run
  it on the unbound collection.

## 0.35.0

### Minor Changes

- [#493](https://github.com/softistx/data/pull/493) [`f8c3c51`](https://github.com/softistx/data/commit/f8c3c511dda443cfa48e00ac65aab221524e2f1c) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `@softistx/mongo/search` gains `foldedPattern(word)`, an unanchored, case-insensitive `RegExp` where each base letter also matches its accented forms and `oe`/`ae`/`ss` match `œ`/`æ`/`ß`, and `searchFilter(typed, { field, mode: 'raw' })` for fields that keep the text as typed. `field` takes one field or an array; the typed words are ANDed and each may match any field. A raw query cannot use an index well: use it on small or tenant-scoped collections.

## 0.34.0

### Minor Changes

- [#490](https://github.com/softistx/data/pull/490) [`22bb266`](https://github.com/softistx/data/commit/22bb26678b106e5a5ed725c3533fca95657ed8ed) Thanks [@SteveGT96](https://github.com/SteveGT96)! - New subpath `@softistx/mongo/search`: a shared text-search helper that matches each typed word inside the stored words. `searchWords(text)` builds the folded words to store in a derived, indexed array; `searchFilter(typed, { field, maxWords, mode })` returns one `$all` of unanchored patterns (or an `$and` of regular expressions with `mode: 'text'` over a `searchText(...)` string), `{}` when nothing searchable was typed. Also `searchKey` (NFD, marks dropped, lower case, `œ`/`æ`/`ß` ligatures, spaces collapsed) and `escapeRegex`. See `docs/guide/text-search.md` for the index recipe and the migration from an anchored `^word` helper.

## 0.33.1

### Patch Changes

- [#484](https://github.com/softistx/data/pull/484) [`dd9a6d3`](https://github.com/softistx/data/commit/dd9a6d3e22f3009d79ff4ccc8555a49d582ef849) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Fix the generated `$jsonSchema` validator listing a field with a `.default()` as required. Adding a defaulted field to an existing collection no longer makes every older document fail updates with `Document failed validation`; the field's type is still checked when present.

## 0.33.0

### Minor Changes

- [`f39a7e9`](https://github.com/softistx/data/commit/f39a7e9f7d69a8ee5f8164941fdf443010af7bda) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Search and vector search. `defineCollection({ searchIndexes })` declares `search` and `vectorSearch` indexes (`autoEmbed` fields allowed); `sync` creates them, updates a changed definition in place with `updateSearchIndex`, rebuilds one whose type changed, and reports them as `SyncReport.searchIndexes`. A server without mongot is reported as `unavailable` and never fails a boot; `requireSearch: true` throws the new `SearchUnavailableError` (`code: 'SEARCH_UNAVAILABLE'`), which `aggregateRead` also raises when a search stage reaches such a server. `aggregateRead` accepts `$search`, `$vectorSearch`, `$scoreFusion` and `$rankFusion` as the first stage (the soft-delete `$match` follows it, and the fusion stages' sub-pipelines are checked for `$out` and `$merge`). New typed helpers: `withScore`, `scoreMeta` and `Scored`. New exports: `SearchUnavailableError`, `isSearchUnavailable`, the `Scored`, `ScoreMeta` and `ScoreStage` types, `diffSearchIndexes`, `definitionCovers` and the search-index types.

## 0.32.0

### Minor Changes

- [`769b7b2`](https://github.com/softistx/data/commit/769b7b2413daccdad35a94e08548212bc308b84a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Support MongoDB 9.0: the `mongodb` peer is now `>=7.6.0 <8` (the first driver that fully supports 9.0), and the specs run on 9.0.8. `sync` no longer sees an index the server reports with `collation: { locale: 'simple' }` as changed and rebuilt, and `onChange` resuming after an election (11602) is covered by a spec. Supported servers: 8.0, 8.3 and 9.0.
  
  `@softistx/mongo-backup` also copes with 9.0: an incremental backup no longer replays `temp` in a collection's creation (9.0 refuses it), and refuses a time-series collection by listing the collections, since 9.0 streams no event for its creation.

## 0.31.1

### Patch Changes

- [#470](https://github.com/softistx/data/pull/470) [`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Publish on npmjs with public access: no token or scope mapping is needed to install.

## 0.31.0

### Minor Changes

- [#453](https://github.com/softistx/nxgt-data/pull/453) [`f847455`](https://github.com/softistx/nxgt-data/commit/f847455de1b0700fdf3a155a12d4e1d906484877) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `aggregateRead(pipeline, options?)` to the collection: a read-only aggregation that puts a `$match` on the live documents first (unless `withDeleted: true`), refuses `$out` and `$merge` at any depth (top level, `$facet` branches, `$lookup` and `$unionWith` sub-pipelines) with a new `WriteStageError` (`code: 'WRITE_STAGE'`, with `stage` and `path`), runs in the collection's session and returns `R[]` for the generic `R` you give. `AggregateReadOptions` and `WriteStageError` are exported.
  
  Migration: an exhaustive `switch` on `DataErrorCode` must add `'WRITE_STAGE'`. Nothing else changes.
  
  Fixes softistx/nxgt-data#452.

## 0.30.1

### Patch Changes

- [#442](https://github.com/softistx/nxgt-data/pull/442) [`4e84325`](https://github.com/softistx/nxgt-data/commit/4e84325dafe9459eb6a2073ab7fbfcb888f7f1dc) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `@softistx/mongo` and `@softistx/mongo-meilisearch` are now public on npmjs (`publishConfig` points at `https://registry.npmjs.org`, `access: public`). Install them with `bun add @softistx/mongo`; no registry setting or token is needed any more. The code and the API are unchanged. The previous versions (`@softistx/mongo` 0.30.0, `@softistx/mongo-meilisearch` 0.6.3) were never published to a registry, so this is the first npmjs release carrying the `UriConflictError` change.

## 0.30.0

### Minor Changes

- [#440](https://github.com/softistx/nxgt-data/pull/440) [`68bc50a`](https://github.com/softistx/nxgt-data/commit/68bc50aa1cea4df8dc8b21f6f8e5a3e541a4b57c) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `connectMongo` now rejects with a `UriConflictError` (`code: 'URI_CONFLICT'`, a `DataError`, exported from the root, the URI never in the message) when a URI is already connected with other options, instead of a plain `TypeError`, so a caller can check `error instanceof UriConflictError` or `error.code === 'URI_CONFLICT'` rather than match the message. It is a new class, not a `ConnectionError`, so the shutdown handler that tests `instanceof ConnectionError` does not catch it. The message is unchanged. Aligns with `@softistx/redis`, which does the same with `RedisError` `URI_CONFLICT`.
  
  Migration: a catch that tests `instanceof TypeError` for this case no longer matches (the class extends `DataError`, not `TypeError`); test `UriConflictError` or the code instead. An exhaustive `switch` on `DataErrorCode` must add `'URI_CONFLICT'`. Nothing else changes.

## 0.29.0

### Minor Changes

- [#394](https://github.com/softistx/nxgt-data/pull/394) [`ea87cc4`](https://github.com/softistx/nxgt-data/commit/ea87cc4a2cc12ab4c758f29dea6608398237e233) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `scopeToTenant(collection, tenantId, { field? })`, a repository bound to one tenant: every filter gets the tenant field set over any caller value, `create` and `createMany` stamp it after the spread, writes by id check ownership first, patches touching the field (plain, under any operator, either side of `$rename`) are refused, an empty filter on `deleteMany`, `hardDeleteMany` and `updateMany` is refused before the tenant is added, and cursors are bound to the tenant. Also exports `tenantField`, `tenantFieldOf`, `isTenantOwned` and the `Scoped`, `ScopedOptions` and `TenantOwned` types, and the `BookkeepingPatch` type. `updateMany` takes `{ withDeleted: true }`, bookkeeping with `$addToSet` and `$pull` on archived documents (typed by an overload), without stamps or version; its hooks follow `audit`. Fixes [#393](https://github.com/softistx/nxgt-data/issues/393).

## 0.28.0

### Minor Changes

- [#381](https://github.com/softistx/nxgt-data/pull/381) [`140a33f`](https://github.com/softistx/nxgt-data/commit/140a33ffe02b91fdb4e48006a131fa055f9aac96) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `findMany`, `findFirst`, `paginate` and `paginateByCursor` take an optional `collation` (the driver's `CollationOptions`), passed to the driver's find. The sort and every comparison of the filter, the keyset `$gt`/`$lt` of a cursor page included, use it, so `paginateByCursor({ orderBy: 'name', collation: { locale: 'en', strength: 2 } })` pages case-insensitively and an index declared with the same collation serves the query, without a collection-level collation.

## 0.27.0

### Minor Changes

- [#344](https://github.com/softistx/nxgt-data/pull/344) [`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The package moved from `@nxgt/mongo` (npm) to `@softistx/mongo` on GitHub Packages, private. Nothing in the API changed: replace `@nxgt/mongo` with `@softistx/mongo` in your imports and `package.json`, and add the `@softistx` scope to `bunfig.toml` with a token that has `read:packages`. `@nxgt/mongo` gets no new version.

## 0.26.0

### Minor Changes

- [#326](https://github.com/softistx/nxgt-data/pull/326) [`389e43d`](https://github.com/softistx/nxgt-data/commit/389e43d3d7fdedb1069ac4599b5f7b2ea44f7133) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `paginateByCursor`'s `orderBy` accepts a dotted path into a nested object (`'quantity.baseQuantity'`), typed against the document by the new `OrderPathOf<Def>`: a path that does not exist is a compile error. The cursor carries the nested value and the `_id` tiebreak.

## 0.25.3

### Patch Changes

- [#323](https://github.com/softistx/nxgt-data/pull/323) [`dc8e9e3`](https://github.com/softistx/nxgt-data/commit/dc8e9e36c7851651e4ac0b0073c4b9fb7f18e72a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `paginateByCursor` no longer throws when the `orderBy` field is null or missing on the last document of a page. Null and missing values are ordered as MongoDB sorts them (first ascending, last descending), the cursor carries `null`, and the next page resumes after it without skipping or repeating a document.

## 0.25.2

### Patch Changes

- [#317](https://github.com/softistx/nxgt-data/pull/317) [`f4a66bc`](https://github.com/softistx/nxgt-data/commit/f4a66bc1062e03ac54335f4a3d18ee08b51f9982) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `Mongo<any>` is assignable again to a structural type with a typed `db` (fixes the 0.25.1 regression): `SoleScope<any>` is `any`, as before, so `tx as unknown as EventsMongo` is no longer needed. `Mongo<C>` stays covariant for every other config.

## 0.25.1

### Patch Changes

- [#314](https://github.com/softistx/nxgt-data/pull/314) [`f163d2c`](https://github.com/softistx/nxgt-data/commit/f163d2cacc7a4b6d378c1c27d8a1ff865aa0a7e4) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `Mongo<C>` is covariant in its config again, as in 0.24.1 (fixes the 0.25.0 regression). 0.25.0 made `SoleScope<C>` (the type of `mongo.db`) a conditional on `IsSole<DbName<C>>`, which TypeScript measured as invariant: a `Mongo<A>` no longer converted to `Mongo<never>` or `Mongo<unknown>` with a plain `as`, and a Mongo opened from a config without `autoSync` was no longer assignable to `MongoOf` of the same config with `autoSync`. `database()` is unchanged: it still requires `from` once several databases are wired.

## 0.25.0

### Minor Changes

- [#304](https://github.com/softistx/nxgt-data/pull/304) [`20f159c`](https://github.com/softistx/nxgt-data/commit/20f159c547a1ab798c96f892b62e7fa30034e37c) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add a `cursorScope` collection option, taken by `getCollection` and by `options` / `optionsFor` of `defineMongo`: the `scope` of every `paginateByCursor` call that gives none, for a host that binds every list to one tenant. A call's own `scope` outranks it, and a collection without it is unchanged.

- [#307](https://github.com/softistx/nxgt-data/pull/307) [`0a4650c`](https://github.com/softistx/nxgt-data/commit/0a4650c15e5ad495fb5256412a1c7c0e30b5870a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `mongo.database(name, { from?, options?, optionsFor? })`: derives, synchronously, a `Mongo` for another database of the same client, with the same collections, buckets, options and `autoSync`, carrying the actor (`as`) and the session or transaction it was derived in. It opens no connection, and like `as` it cannot be closed, so the client stays open. `from` names the source database and is required when the Mongo holds several. `options` and `optionsFor` are merged over the source's for that database (the derived ones win, even over the source's `optionsFor`); `db`, `session`, `actor` and `autoSync` are refused. The name is checked at call time, and a refusal is the new `WiringErrorCode` `DATABASE_NAME`.
  
  Behaviour change: the memo behind the public `autoSync` / `resetAutoSync` is now kept per client and database name instead of per `Db` object, so two `Db` objects of one database sync once.

### Patch Changes

- [#312](https://github.com/softistx/nxgt-data/pull/312) [`a9374d4`](https://github.com/softistx/nxgt-data/commit/a9374d4e82ff343b332a281f5119b7598f5df05d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Document that mongodb 7.8 ignores `timeoutMS`: a transaction retrying a deterministic collision always runs the driver's full 120-second window, and `ping` reports a slow server through its own timer (`ConnectionError`). The GridFS transactional-collision spec no longer relies on `timeoutMS`, which left it looping under mongodb 7.8 and timed out the specs after it ([#308](https://github.com/softistx/nxgt-data/issues/308)).

## 0.24.1

### Patch Changes

- [#303](https://github.com/softistx/nxgt-data/pull/303) [`fda5fcb`](https://github.com/softistx/nxgt-data/commit/fda5fcb872fb6d621afc6652f5f10f47609de5cb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Document, and pin with a test, that `close()` on a Mongo built with a given `client` leaves the client open and every other Mongo on it working.

## 0.24.0

### Minor Changes

- [#264](https://github.com/softistx/nxgt-data/pull/264) [`73f0552`](https://github.com/softistx/nxgt-data/commit/73f05527bbfba76b13d559fce19e02df7db43e4a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add silent updates: `update(id, patch, { audit: false })` and `updateMany(filter, patch, { audit: false })` leave `version`, `updatedAt` and `updatedBy` as they were and run no `after` hook (the `before` hooks still run, with `context.audit === false`), while still running in the collection's session and coercing the patch. MongoDB's change stream still reports the write.

## 0.23.1

### Patch Changes

- [#247](https://github.com/softistx/nxgt-data/pull/247) [`de0bbb9`](https://github.com/softistx/nxgt-data/commit/de0bbb9b1d8a6bd28dac1d587960534ba9e84f74) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `retryTransient: false` no longer hands back a commit whose result is unknown. The callback still runs exactly once, but a commit that fails with `UnknownTransactionCommitResult` (other than `MaxTimeMSExpired`) is now retried on its own for up to 120 seconds, as the driver's `withTransaction` does, instead of reaching a caller whose own retry could apply the work twice.

## 0.23.0

### Minor Changes

- [#244](https://github.com/softistx/nxgt-data/pull/244) [`abb0105`](https://github.com/softistx/nxgt-data/commit/abb010500c5ae4e3764d26c682fa507253ae098f) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `defineMongo` takes `transactions: { retryTransient: false }`, a client-wide default for the `retryTransient` of every transaction the Mongo starts. A call's own `retryTransient` outranks it, and with neither the body is retried as before. A call that joins an open transaction takes no default and does not throw, and a derived Mongo keeps it. A `transactions` that is not an object, an unknown key in it or a non-boolean `retryTransient` is refused with a `CONFIG` `WiringError`, and so is a `transactions` inside one database of `databases`. The types `TransactionsConfig` and `NoTransactionsInDatabase` are exported.

## 0.22.0

### Minor Changes

- [#240](https://github.com/softistx/nxgt-data/pull/240) [`f765424`](https://github.com/softistx/nxgt-data/commit/f765424bbab44c246ce172bc2626299730732c75) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `withTransaction` and `mongo.transaction` take `retryTransient: false`, which runs the callback exactly once and hands the first transient error (from a write or from the commit) back as a `DataError` labelled `TransientTransactionError`, for the caller's own bounded retry. The default stays the driver's 120 s retry.

## 0.21.0

### Minor Changes

- [#237](https://github.com/softistx/nxgt-data/pull/237) [`9624d5e`](https://github.com/softistx/nxgt-data/commit/9624d5ed25c98de8231b0ec3a57f5478bc5b1287) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `withTransaction` and `mongo.transaction` now let the driver retry a transient error raised by a collection method: it arrives as a `DataError`, which the driver does not retry, so a write conflict inside a transaction used to fail instead of running the callback again. `DataError` also carries the driver error's `errorLabels` and a `hasErrorLabel(label)`. An abort that is labelled transient but happens every time, such as `putOnce` against a stray committed chunk inside a transaction, is now retried until the driver's window closes (120 seconds by default) and then fails with the abort on the `DataError`'s `cause`, where it used to fail at once.

## 0.20.0

### Minor Changes

- [#234](https://github.com/softistx/nxgt-data/pull/234) [`aa112a3`](https://github.com/softistx/nxgt-data/commit/aa112a302a5aa3047c64df105ff25dab39152473) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `paginateByCursor` takes an optional `scope` that binds a cursor to one list, so a cursor written for another scope, or for none, is refused with an `InvalidCursorError`.

## 0.19.3

### Patch Changes

- [#199](https://github.com/softistx/nxgt-data/pull/199) [`8a288ae`](https://github.com/softistx/nxgt-data/commit/8a288ae71d014c5637cf2ddb8a83053a8a3b6292) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Accept TypeScript 7 as a peer: the `typescript` peer range is now `^6.0.3 || ^7.0.0`.

## 0.19.2

### Patch Changes

- [#197](https://github.com/softistx/nxgt-data/pull/197) [`0895cc1`](https://github.com/softistx/nxgt-data/commit/0895cc1735181ba6ee624534b052f794d801433a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The declaration files now import each other with a `.js` extension, so a project with `moduleResolution: "nodenext"` (or `node16`) sees every export. Before, a name re-exported through a relative module was missing there (TS2305), as `@nxgt/mongo`'s were.

## 0.19.1

### Patch Changes

- [#176](https://github.com/softistx/nxgt-data/pull/176) [`a744fd6`](https://github.com/softistx/nxgt-data/commit/a744fd6b3e6f1aa2d56ebefeb7bf3429c342b2b3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A `ping` right after the server is lost answers within its deadline instead of after server selection's 30 s. `timeoutMS` does not bound server selection, so the second ping on a connected client that had just lost its server waited `serverSelectionTimeoutMS`; `ping` now races a timer set at `timeoutMS` plus a 250 ms grace, and answers `{ ok: false }` with a `ConnectionError` (`ping: no answer in …ms`) when it wins. The driver's own `MongoOperationTimeoutError` still comes first whenever the driver honours the deadline. The wiring's `ping` for a `client` handed in uses the same one.

## 0.19.0

### Minor Changes

- [#174](https://github.com/softistx/nxgt-data/pull/174) [`3b60d9a`](https://github.com/softistx/nxgt-data/commit/3b60d9aa2fabedf7984666299809780100fe32c4) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The MongoDB wiring of `@nxgt/mongo-kit` is now in this package. New exports: `defineMongo`, which checks a configuration of one or several databases and freezes it without connecting to anything, and `openMongo`, which opens the clients and gives back a `Mongo` whose `db` is the driver's own with every collection and every GridFS bucket typed on it — `mongo.db.users.create(…)`, `mongo.db.avatars.put(…)` — plus `as(actor)`, `withSession`, `transaction` (the collections and the buckets in the same session), `sync()`, `syncBuckets()`, `ping()` and a `close()` that gives back only the clients it opened. `discoverCollections` reads definitions from a glob for scripts, under Bun. Every refusal of the wiring is a `WiringError`, a `TypeError` with a `code` (`CONFIG`, `COLLISION`, `NO_DATABASE`, `SEVERAL_DATABASES`, `TRANSACTION`, `DERIVED`, `DISCOVERY`). The types come with them: `Mongo`, `MongoOf`, `MongoConfig`, `MongoConfigInput`, `MongoActor`, `MongoTransactionOptions`, `WiredCollectionOptions`, `WiredBucketOptions`, `WiringErrorCode`, `WiringErrorOptions`, `DbScope`, `SoleScope`, `DbName`, `DbMemberName`, `DatabaseConfig`, `CollectionsIn`, `CollectionsOf`, `BucketsIn`, `BucketsOf`, `BucketSyncReport`, `DiscoverOptions`, `NoCollision`, `NoBucketCollision`, `NoOwnedBucketOption`, `NoBucketsToOption` and `Unwired`.
  
  It is what `@nxgt/mongo-kit` shipped, renamed: `createKit` is `openMongo`, `defineConfig` is `defineMongo`, `KitError` is `WiringError`, `MongoKit` is `Mongo`, `KitOf` is `MongoOf`, `KitConfig` and `KitConfigInput` are `MongoConfig` and `MongoConfigInput`, `KitActor` is `MongoActor`, `KitTransactionOptions` is `MongoTransactionOptions`, `KitBucketOptions` and `KitCollectionOptions` are `WiredBucketOptions` and `WiredCollectionOptions`, and `ReservedName` is `DbMemberName`. The messages follow: they begin `defineMongo:` and `openMongo:`, and the ones that named the object read `db: this Mongo has several databases. …`, `No database "…" in this Mongo: …` and `close: this Mongo came from … Close the one openMongo returned …`. The guides, the troubleshooting entries and the roadmap moved here with it. Nothing existing changes.

## 0.18.2

### Patch Changes

- [#143](https://github.com/softistx/nxgt-data/pull/143) [`85573aa`](https://github.com/softistx/nxgt-data/commit/85573aa3af6ac1863bd87a68f0fc5fda90c000bb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Build and type-check under a stricter `tsconfig` — `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals` and the rest — so the published declarations compile under any of them in an application. One thing the built JavaScript does differently: class fields are defined as JavaScript defines them (`useDefineForClassFields`), so an error's fields are its own properties from construction, listed in the order they are declared. Their values are unchanged, and `GuardError.retryAfter` is still absent when it was not given.

- [#143](https://github.com/softistx/nxgt-data/pull/143) [`85573aa`](https://github.com/softistx/nxgt-data/commit/85573aa3af6ac1863bd87a68f0fc5fda90c000bb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Compile under `exactOptionalPropertyTypes` and the rest of the stricter `tsconfig` an application may hold. `page`, `pageSize`, `withDeleted`, a collection's and a bucket's `session`, `startAfter` and a file listing's `after` take `undefined` as left out, and so does a field of an update's patch, which is dropped as before — so a validated body whose optional fields are typed `T | undefined` is a patch there too. `_id: undefined` stays refused, now by the types as well under that setting. Types only.

## 0.18.1

### Patch Changes

- [#129](https://github.com/softistx/nxgt-data/pull/129) [`2607662`](https://github.com/softistx/nxgt-data/commit/2607662b5044bae56de5e65c225c08138d1f966e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Say where `serverCodeName` comes from. A write error — one document refused inside the server's insert, update or delete command — carries no `codeName`, so `updateMany` gives `serverCode: 121` with no name where `update` (a `findAndModify`) gives `DocumentValidationFailure`. Match on `serverCode`.

- [#131](https://github.com/softistx/nxgt-data/pull/131) [`1fec6f1`](https://github.com/softistx/nxgt-data/commit/1fec6f19a24701217cda2ae6d6426259c3588037) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Say that without post-images an update read after its document was hard deleted arrives with `document: undefined`: the document is looked up when the change is read, and a subscription only a little behind is enough.

## 0.18.0

### Minor Changes

- [#127](https://github.com/softistx/nxgt-data/pull/127) [`3bf3ff2`](https://github.com/softistx/nxgt-data/commit/3bf3ff2e456676230d16299b2bd64d94a06239ac) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `update`, `updateMany` and `upsert` in `@nxgt/mongo` no longer send a patch that names `_id`. A patch that gives `_id` as a field, through any operator (`$set`, `$setOnInsert`, `$unset`, `$rename` onto it or away from it, `$currentDate`, `$min`, `$max`…), under a path such as `_id.x`, or even as `undefined` or through a cast, is refused before anything is sent and before any hook runs, with a bare `TypeError`: `update on "users": "_id" is immutable, and an update never writes it. Leave it out; a document that needs another _id is a new document`. `updateMany on …` is the same refusal, and `upsert on "users": "_id" is immutable, and an upsert never writes it. Name it in the filter, which is what an inserted document is seeded from` is the one for an upsert's values, where the `_id` an insert gets now goes in the filter. What a `before` hook returns is checked again. The message names the call and the collection, never the value.
  
  **A behaviour change, so a minor.** A new `_id` used to reach the server and come back as a plain `DataError` with `serverCode: 66` (`ImmutableField`) — on an upsert, in a message that quoted the value; the same `_id` went through as no change, and an `_id` in an upsert's values chose the id of an insert. Each of these throws now. `FixedOnUpdate` includes `'_id'`, so `Patch`, `ManyPatch`, `UpsertOf`, `WritableDocumentOf`, `WritableFieldOf`, `WritablePath` and `RemovablePath` leave it out: `update(id, { _id })`, `update(id, { $set: { _id } })` (`$set: { _id: undefined }` included) and `upsert(filter, { _id })` no longer compile, and neither does a whole document, as the schema types it, handed to `update` on a collection with no stamps. **One gap:** a top-level `_id: undefined` — `update(id, { _id: undefined, name })`, `upsert(filter, { _id: undefined, rank })`, or the idiom `update(id, { ...body, _id: undefined })` — still compiles, because `_id?: never` accepts `undefined` unless the consumer turns on `exactOptionalPropertyTypes`; it is refused at run time only. What newly breaks at run time is a whole document spread back into an update — `update(id, { ...doc, title })` where `doc` came from a `raw` or driver read, a client body with `id` taken off, or a collection whose schema declares its own `id`; a spread of this package's own `getById` result already threw in 0.17, on `id`. Take `_id` out of the patch.
  
  **Moving `_id` into an upsert's filter is not the same call.** The filter is also the match: `upsert({ title: 'a', _id: chosen }, …)` matches that title **and** that id, so where 0.17's `upsert({ title: 'a' }, { _id: chosen, … })` matched on the title alone, it now inserts a second document or fails with `ConflictError` on a unique index. An upsert keyed on a business field that also picks the id of its insert has no exact equivalent: derive `_id` from the key, or read first and `create` or `update`.
  
  The driver's own methods are untouched: `updateOne`, `findOneAndUpdate`, `replaceOne`, `bulkWrite` and `raw` check nothing, and the server refuses a changed `_id` there as before.
  
  `@nxgt/drizzle`: documentation only. The table in `docs/guide/stamps.md` of what differs from `@nxgt/mongo` now says that `_id` is refused there too, and lists the two differences that remain — a key given as `undefined`, and a key in an upsert's values. No code changed.

## 0.17.1

### Patch Changes

- [#105](https://github.com/softistx/nxgt-data/pull/105) [`528be97`](https://github.com/softistx/nxgt-data/commit/528be97359691b5bfe8f0ad08f09e0fc525e9115) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `put` and `putOnce` in `@nxgt/mongo/gridfs` refuse a source that has nothing left to give, rather than storing it as an empty file. A `ReadableStream` that was read — to the end or in part — or that someone holds a reader on, a `Response` whose body was read or is held that way, a node `Readable` that was read, ended or destroyed, and a generator these calls read before are now a `TypeError` naming the call and the bucket (`put on "avatars": this stream was already read, or is held by another reader, so it has nothing left to store. …`), thrown on the first read, before any chunk is written. The case that mattered is a transaction the driver retries — a bucket's first upload with `autoSync` fails its commit with 112 and is one: the second run read the spent stream as empty and stored a file of 0 bytes, with no error, beside whatever the callback committed. It now fails the transaction, which commits nothing. A put refused before it reads — an `_id` already taken — leaves the stream to the next call. `@nxgt/mongo-kit`'s docs on the `autoSync` retry say the stream is refused now, and a spec pins it through the kit.
  
  Two messages changed with it. A `Response` whose body was already read gets the refusal above instead of `put: this Response has no body…`, which now only answers a response that never had a body and reads `put on "avatars": this Response has no body, so it has nothing to store.` A source of no readable shape reads `put on "avatars": expected a file, a blob, a response, a stream or bytes, not a number` — the call, the bucket and the kind or class of what was given, where it used to print the value itself. Not detected, and documented as such: an iterable that hands out a new iterator over a one-shot resource, and a generator the caller drained before `put`.

- [#101](https://github.com/softistx/nxgt-data/pull/101) [`77e7140`](https://github.com/softistx/nxgt-data/commit/77e7140570a540ba3ed66edb0d9cc98b4a23ccfc) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The roadmap records an audit journal as not planned. `actors` stamps and an `after` hook, which sees each write with its actor and its session, already let an application keep its own journal in the same transaction.

## 0.17.0

### Minor Changes

- [#70](https://github.com/softistx/nxgt-data/pull/70) [`1f99fcb`](https://github.com/softistx/nxgt-data/commit/1f99fcb8bbf37e6af9cc19a0b919c9c7d6a9a893) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A bucket with no chunk index says so, once, instead of being quietly slow.
  
  Nothing creates a bucket's indexes on its own: `GridFSBucket` takes no
  session, so this package writes chunks itself, and the driver's habit of
  creating `files_id_1_n_1` on the first upload went with it. Until
  `syncIndexes()` has run, reading one file's bytes examines every chunk
  document of the bucket — the cost grows with the bucket rather than with the
  file, the read still works, and nothing said a word.
  
  The first read of such a bucket now emits one `process` warning:
  
  ```
  (node:1) [NxgtGridFSMissingIndex] Warning: Bucket "avatars" has no
  files_id_1_n_1 on "avatars.chunks": every read scans the whole collection, and
  the cost grows with the bucket rather than with the file. Call syncIndexes()
  at start-up, or bind with autoSync.
  ```
  
  ```ts
  process.on('warning', (warning) => {
  	if ((warning as { code?: string }).code === 'NxgtGridFSMissingIndex') {
  		log.warn(warning.message);
  	}
  });
  ```
  
  `process.emitWarning` rather than a logger or a `console.warn`: it is the one
  channel every application already has, and it can be listened to or silenced
  without this package taking an opinion on logging. It is emitted once per
  database and bucket for the life of the process, costs one `indexes()` round
  trip, never throws, and never delays the read — the probe runs beside it. A
  bucket bound with `autoSync`, or an application that calls `syncIndexes()` at
  start-up, never sees it.

- [#70](https://github.com/softistx/nxgt-data/pull/70) [`1f99fcb`](https://github.com/softistx/nxgt-data/commit/1f99fcb8bbf37e6af9cc19a0b919c9c7d6a9a893) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Every refusal that had a sentence and nothing else now names what failed.
  
  **A pagination number says which call refused it.** A collection's `paginate`
  and `paginateByCursor` and a bucket's `paginate` all take a `page`, a
  `pageSize` or a `limit`, and all three used to refuse one with `limit must be
  an integer of at least 1, not 0` — the same sentence, so a log line said which
  listing produced it never.
  
  ```ts
  await files.paginate({ limit: 0 });
  // RangeError: paginate on "uploads": limit must be an integer of at
  //             least 1, not 0
  ```
  
  The bucket's own check was a second copy of the collection's; it is now the
  same one. It takes no maximum, because a bucket has no `maxPageSize` and
  giving it one here would cap a listing that is uncapped today.
  
  **A cursor says which listing rejected it, and along which columns.**
  
  ```ts
  await posts.paginateByCursor({ after: cursorFromAnotherPage });
  // InvalidCursorError: Invalid cursor in paginateByCursor on "posts": it
  //                     holds 2 value(s) where the ordering _id:asc needs 1 (_id)
  ```
  
  **And it wears the cursor class.** That one refusal was a bare `DataError`
  with `code: 'DATABASE'`, while the three beside it were `InvalidCursorError`
  with `INVALID_CURSOR` — so a handler mapping codes to statuses answered 500
  to the one cursor failure a client can cause by pasting the wrong page's
  link. It is an `InvalidCursorError` now, and one `catch` takes all four.
  
  The lead stays where it was, because `Invalid cursor` is the part a consumer
  searches for. `decodeCursor` takes an optional third argument for the same
  reason; `pageWindow` and `cursorLimit` take an optional trailing one. All are
  optional, so no existing call changes.
  
  **A GridFS chunk that holds no bytes names the chunk, the file and the
  bucket**, the way a missing chunk and a truncated one already did:
  
  ```
  Chunk 4 of file 6721… in "uploads" holds a string where its bytes should be:
  the chunk was written by something that is not GridFS, or its `data` was
  overwritten
  ```
  
  It reports the *shape* of what was stored, never its value.
  
  **An upsert the server answers with no document is a `DataError`, not a
  `TypeError`.** MongoDB does not do that, and the message now says so and says
  where to report it. It mattered because every other refusal of the same call
  *is* a `TypeError` written by this package and *is* the caller's mistake:
  wearing the same class and the same `upsert: "users"` prefix left no way to
  tell the caller's mistake from the one thing that should never happen.

## 0.16.0

### Minor Changes

- [#68](https://github.com/softistx/nxgt-data/pull/68) [`2e63c80`](https://github.com/softistx/nxgt-data/commit/2e63c80a3530fb5cc600c2deb2ddc1d1b68bfd19) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A connect that a close interrupts is a `ConnectionError`, not a bare `Error`.
  
  ```ts
  import { ConnectionError } from '@nxgt/mongo';
  
  try {
  	await connectMongo(uri);
  } catch (error) {
  	if (error instanceof ConnectionError) {
  		// The shared client went away mid-connect: worth trying again.
  	}
  }
  ```
  
  It is a `DataError` like the rest of this package's failures, with
  `code: 'CONNECTION'`, so a handler that already maps `DataError` codes to
  statuses covers it without a second branch. MongoDB's own refusal to connect
  is still the driver's error, unchanged — this is only what *this* package
  decides.
  
  **It carries no URI**, and a spec asserts it: a connection string holds the
  password, and this package prints none.

## 0.15.1

### Patch Changes

- [#66](https://github.com/softistx/nxgt-data/pull/66) [`5c5aa1d`](https://github.com/softistx/nxgt-data/commit/5c5aa1d8b8902c25e9a6a8a12b1ce44834c943f6) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Every package now ships a `docs/` folder, linked from its npm page.
  
  The README stays the short version: what the package is, how to install it,
  and one copy-paste example per area. `docs/` is the long one — a guide page
  per area with the option tables, the defaults, what is returned and what is
  thrown; a `troubleshooting.md` whose headings are the exact error text you
  would paste into a search box, with the line that prevents each one; and a
  `roadmap.md` saying what is coming, and what is deliberately not.
  
  `docs` is named in each package's `files`, so it travels in the tarball
  rather than living only on GitHub.

## 0.15.0

### Minor Changes

- [#63](https://github.com/softistx/nxgt-data/pull/63) [`b4f07aa`](https://github.com/softistx/nxgt-data/commit/b4f07aa4c497bec08297a0c4bd9cb0ea57ccc682) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `putOnce` stores a file under the id its bytes decide, and two callers can no
  longer both win.
  
  The old rule elected the copy first in `(uploadDate, _id)` — a key that says
  nothing about the order the documents become **visible**. Measured, by holding
  one caller's `files` insert open: the call that finished last carried the
  earliest key, so the calls that finished before it could not see it, each
  found itself first, and the bucket kept two copies under two different ids
  while all three callers were told their bytes were safe. It is what a loaded
  CI machine produced on its own.
  
  The election is now the server's. A file written by `putOnce` is stored under
  the first twelve bytes of its sha256, so two callers storing the same bytes
  collide on the unique `{ files_id, n }` index and then on `_id`. The caller
  that loses has written nothing that survives, takes back only the chunks it
  wrote itself, and is given the copy that won: **`putOnce` never deletes a
  stored file.** A copy `put` wrote is still found and given back.
  
  What changes for a caller:
  
  - The `_id` of a deduplicated file is its content. The timestamp an
    `ObjectId` normally opens with is digest here, and means nothing;
    `uploadDate` is the date.
  - `putOnce` takes no `id`, at the type level and at run time. Use `put` to
    choose one.
  - `putOnce` creates the bucket's indexes once per process if they are not
    there, whatever `autoSync` says: the unique `{ files_id, n }` index is half
    of the election.
  - A file stored under that id whose digest is not the one asked for is a
    `ConflictError` rather than the wrong bytes.
  - The caller that loses waits for the winner's document, which is one round
    trip away. The wait is bounded at ten seconds, and what it runs out on is a
    write that claimed the id and never finished: a `ConflictError` naming it.
  - Inside a transaction a collision is the transaction's to lose. Measured:
    the duplicate key aborts it on the server, so what comes back is the
    driver's abort rather than this package's `ConflictError`.
  - A chunk an interrupted write left where this file's own would go is a
    `ConflictError` too, rather than a file stored short; one past its last
    chunk collides with nothing and is left alone.
  - A claim that was let go is taken over rather than waited out, after asking
    once more whether those bytes have turned up meanwhile. An id claimed and
    let go twice under one call is a `ConflictError` asking for a retry.
  - Files stored by 0.14.0's `putOnce` keep their own ids. They are still found
    by digest and given back, so nothing needs moving.

## 0.14.0

### Minor Changes

- [#60](https://github.com/softistx/nxgt-data/pull/60) [`a6cac9b`](https://github.com/softistx/nxgt-data/commit/a6cac9bf5f22c44c9b6e1b211ae8946e4658cad3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `@nxgt/mongo/gridfs`: files in MongoDB, with the shape the rest of the package
  has — a bucket described once, metadata that is a schema, and a handle that is
  typed.
  
  ```ts
  import { defineBucket, getFiles } from '@nxgt/mongo/gridfs';
  
  export const avatars = defineBucket({
  	name: 'avatars',
  	metadata: z.object({ userId: objectId(), width: z.int().optional() }),
  });
  
  const files = getFiles(db, avatars);
  const saved = await files.put(Bun.file('ada.png'), {
  	metadata: { userId: '68ca1f0f2b1c4d5e6f7a8b90' },
  });
  app.get('/files/:id', (c) => files.serve(c.req.raw, c.req.param('id')));
  ```
  
  A write takes what Bun gives it — `Bun.file`, a `Blob`, a `File`, a
  `Response`, a `ReadableStream`, bytes, a string, anything async-iterable — and
  reads the type and the filename off the source when it knows them. A read is
  a handle that has read nothing: the size, the type, the digest and the
  metadata come from the one `files` document that finding it cost, and
  `stream`, `bytes`, `text`, `json`, `blob` and `response` are what fetch.
  
  `serve(request, id)` answers the whole file, the range the request asked for
  as a `206`, `304` when the caller already has the bytes, `416` when the range
  cannot be met, and `404` when there is no such file — an id that could not
  name one included, so a junk path parameter is never a `500`. The headers of
  the `init` you pass ride on every answer, the ones with no body included; an
  answer that carries bytes adds `Content-Length`, `Accept-Ranges` and
  `Last-Modified`, plus `Content-Type` when the file carries one, an `ETag` when
  the bucket hashes, and a `Content-Disposition` that carries a non-ASCII
  filename intact when you ask for a download. The conditional request is
  `If-None-Match` only, so a bucket bound `hash: false` has no `ETag` and never
  answers `304`. `putOnce` stores the same bytes once, two callers at once
  included. `paginate` is this package's cursor pagination, ordered on
  `uploadDate` **and** `_id`, filtering on the metadata with the same string
  coercion as everywhere else.
  
  It runs in a transaction, which the driver's own GridFS cannot: measured on
  mongodb 7.6.0, **no** GridFS call takes a session — not the upload, not the
  download, not `delete`, not `rename` — so a write through `GridFSBucket`
  leaves the transaction it was asked to run in without a word. This package
  writes and reads the chunk documents itself.
  
  `syncIndexes()` creates the four indexes a bucket needs, and `autoSync` does
  it before the first call that needs one. Call one or the other: nothing else
  creates them, because the driver built two of them on its first upload and
  this package no longer uploads through the driver.
  
  Also new: `CorruptFileError`, raised while reading a file whose bytes are not
  all there — naming the chunk when one is missing, and the file and both counts
  when one is merely short. A read never comes back quietly truncated.

## 0.13.1

### Patch Changes

- [#58](https://github.com/softistx/nxgt-data/pull/58) [`12baf06`](https://github.com/softistx/nxgt-data/commit/12baf06b46131bceedd596dc5cc09702dc6027d1) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `upsert` no longer writes, on the half that matched, things `update` would
  never write: a field the stored document is **missing** is no longer filled
  from the schema's default, and a document with no `createdBy` is no longer
  credited to whoever happened to upsert it.
  
  Measured on mongod 8.2: the server seeds an inserted document from the filter
  before the pipeline runs, so `$type` of `$_id` is `missing` on an insert whose
  filter did not name `_id`, and `objectId` on the update that follows — and
  because an upsert's filter already refuses the `$and`/`$or` that could hide an
  `_id`, that is a sound signal wherever the filter carries none.
  
  A filter that **does** name `_id` — a collection keyed by a string `_id` has
  to — takes the signal away, and there each field still falls back to its own
  absence. That narrow case is what the Traps now describe; it was the general
  case before.

## 0.13.0

### Minor Changes

- [#56](https://github.com/softistx/nxgt-data/pull/56) [`9117fff`](https://github.com/softistx/nxgt-data/commit/9117fffc1897452d1503c814fc878dbd8082286e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `upsert(filter, values)`: the live document that matches, changed — or a new
  one — in one round trip, with no read to go stale in between. Two requests
  racing on the same key give one document and not two **when a unique index
  covers that key**; without one, MongoDB may insert twice. The loser of that
  race meets the index and rejects with `ConflictError`; nothing here retries.
  
  ```ts
  const user = await users.upsert({ email: 'ada@example.com' }, { name: 'Ada' });
  ```
  
  An insert lands what `create` would have landed: the schema's defaults,
  `createdAt`, `createdBy` and version 0. An update does what `update` does:
  `updatedAt`, `updatedBy`, and the version raised by one — `createdAt` and
  `createdBy` are never moved. It is sent as **one** aggregation pipeline
  update, which is what makes that branch possible: measured on mongod 8.2,
  `$inc: { version: 1 }` beside `$setOnInsert: { version: 0 }` is refused by the
  server, and `$inc` alone starts an inserted document one ahead of a created
  one.
  
  The filter seeds an insert, which makes it unlike every other filter in this
  package — it is written, not only matched — so it is checked as a write is.
  A condition rather than a value (an operator bag or a regular expression), a
  field the schema does not have, a stamp the collection keeps, `$and`/`$or`
  — the server seeds from inside those too, measured — and a dotted path are
  each a `TypeError` naming the field. `_id` is allowed, and required there
  when the schema fills `_id` with something that is not an `ObjectId` — the
  server generates one before the pipeline runs, so an upsert cannot apply that
  default and asks rather than land a document `create` would not have landed.
  
  An upsert must always be able to insert, so the seeds, the values and the
  schema's defaults are parsed as a whole document before the server is asked:
  a missing required field is the `ZodError` `create` would have raised, and
  not a server `ValidationError` on the day the document happened not to be
  there. The cost is that such a field has to be named on every upsert,
  matching or not.
  
  The values are the document's own fields, each optional, and no operators.
  Which half ran is told to the hooks: `afterCreate` or `afterUpdate` runs
  according to what the server did, and the new `beforeUpsert` is the one hook
  that runs before — until the server answers, which of the two it will be is
  not known.
  
  Also recorded in the Traps, measured while building this: a **filter** does
  not refuse a field the schema has no idea about, here or anywhere else — the
  driver's `Filter<T>` carries `Document`'s index signature. Sorts, projections
  and patches are checked; filters are not.

## 0.12.1

### Patch Changes

- [#54](https://github.com/softistx/nxgt-data/pull/54) [`6f08b69`](https://github.com/softistx/nxgt-data/commit/6f08b6905b7b73d29afbb99cd7e87b7054f3e3c5) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Four things these packages do that their documentation did not say, each one
  measured, and recorded rather than changed.
  
  - **`@nxgt/mongo`: a read is never checked against the schema.** `validate` is
    about writes, so a document written by `raw`, by a migration or before a
    field existed comes back typed as though the field were there. Parse what
    you read when it matters.
  - **`@nxgt/drizzle`: `findById` with a value the column's type refuses throws.**
    On a `uuid` primary key, `findById('nope')` is a `DataError` with
    `code: 'DATABASE'`, not an empty read.
  - **`@nxgt/mongo`: `$setOnInsert` does nothing.** No write this package makes
    is an upsert, so there is no insert for it to apply to.
  - **`@nxgt/mongo-meilisearch`: a reindex holds one id per live document in
    memory** and pages the whole index. It is a deployment step.
  
  `@nxgt/drizzle`'s "`paginate` counts, then reads" was also corrected: the two
  queries run together. Two queries are still not one snapshot.

## 0.12.0

### Minor Changes

- [#51](https://github.com/softistx/nxgt-data/pull/51) [`5012472`](https://github.com/softistx/nxgt-data/commit/5012472fdcbb374961b2d604303c9f732da69114) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A string that arrives from outside is now read from the schema, so a handler
  no longer parses ids or dates before a query.
  
  `getCollection` reads the collection's Zod schema once and converts, in
  filters, in writes, in hooks and in the id argument of `findById`, `getById`,
  `update`, `delete`, `hardDelete` and `restore`: a 24-hex string where the
  schema says `bsonType: 'objectId'` becomes an `ObjectId`, and a date string
  where it says `z.date()` becomes a `Date`. The same happens inside `$eq`,
  `$ne`, the comparisons, `$in`, `$nin`, `$all`, `$each` and `$not`, under
  `$and`/`$or`/`$nor`, at a nested path and in the `$elemMatch` that names it, in
  a patch of fields and in one written in operators, and in `onChange`'s filter.
  
  The types say the same thing: an `ObjectId` field takes `ObjectId | string`
  and a `Date` field takes `Date | string`, everywhere the collection reads one.
  `FilterOf<Def>` and `NewOf<Def>` are exported for typing your own functions
  over them. The hooks are unchanged and still see the stored forms: the reading
  happens before they run.
  
  Nothing is guessed at, because a wrong guess is a query that silently matches
  nothing. An id is 24 hexadecimal characters; a date is `2026-01-01`, or a time
  with a zone on it — `'5'`, `'2026'`, `'2026-02-31'` and `'2026-01-01T00:00'`
  are all things `new Date` reads and none of them means one instant, so all four
  are handed on for the schema to refuse by name. A number is never a date, and a
  field the schema does not declare is passed to the server untouched.
  
  `coerce: false` turns it off for a collection.

## 0.11.0

### Minor Changes

- [#31](https://github.com/softistx/nxgt-data/pull/31) [`62bd44b`](https://github.com/softistx/nxgt-data/commit/62bd44b3012d3db6d5c55474eb7ba47d73c9dd3b) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `onChange`'s subscription gains `position`: where the stream is, changes or not. `resumeToken` is the last change handled and stands still while the collection is quiet; `position` is that token, or, after a read that brought nothing, the point the server gave, and every change up to it has been handled. A worker that records `position` instead is not sent back to the start of a long silence by a history the server has since dropped.

## 0.10.0

### Minor Changes

- [#28](https://github.com/softistx/nxgt-data/pull/28) [`beb6ebd`](https://github.com/softistx/nxgt-data/commit/beb6ebdee5328c6c74d0e66e007080876313e0a1) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add migrations in code, under `@nxgt/mongo/migrations`.
  
  - `defineMigration({ id, up, down?, transaction? })` declares one. `migrate(db, list, { to?, dryRun? })` applies the pending ones in order, each in a transaction together with its record. `transaction: false` is for index builds and `collMod`.
  - `rollback(db, list, { to?, dryRun? })` undoes the last applied migration, or every one after `to`. It refuses before undoing anything if one of them has no `down`.
  - `migrationStatus(db, list)` reports each migration as `applied`, `pending` or `missing`.
  - The list may only grow at its end: an id listed twice, an applied migration no longer listed, or a pending one before an applied one is refused before anything runs.
  - A renewed lock in `<collection>_lock` keeps two runs from migrating at once. A second run fails with `MigrationLockedError`, and a run that loses its lock stops before its next migration.
  - New error codes: `MIGRATION` (`MigrationError`, which names the migration) and `MIGRATION_LOCKED`.

## 0.9.0

### Minor Changes

- [#25](https://github.com/softistx/nxgt-data/pull/25) [`2ee8fe3`](https://github.com/softistx/nxgt-data/commit/2ee8fe3dac161f0e795bab438729e3078c888e12) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Type and guard what a write may say about the stamps.
  
  - `create` takes `createdAt` and `updatedAt` as optional `Date`s and keeps them.
  - `update` and `updateMany` take `updatedAt`, and `$currentDate` on it is left to the server instead of conflicting with the stamp the collection adds.
  - A refusal is a compile error and, before anything is sent, a `TypeError`; `raw` is the way to set a stamp by hand. One is runtime only: an expected version on a collection opened with `optimisticLock: false`.
  - `validate: 'off'` now fills the stamps the collection keeps, since a caller can no longer give them.
  - `undefined` values inside an update operator are dropped, as they already were at the top of a patch.
  - The field builders have explicit return types (`ObjectIdField`, `TimestampField`, `DeletedAtField`, `VersionField`, `ActorField`), so an editor shows the stamps as `Date` rather than as inferred aliases.
  - New exports: `StampNameOf`, `VersionNameOf`, `SetByCollection`, `FixedOnUpdate`, `ManyPatch`, `ExpectedVersion`, `WritableDocumentOf`, `WritableFieldOf`, `WritablePath`, `RemovablePath`, `ObjectIdField`.
  
  **Breaking:**
  
  - The expected version is given in `update`'s patch, under the version field's configured name (`{ subject, revision: 3 }`). The `expectedVersion` option is gone, and `UpdateOptions` with it. The version must be a whole number and needs the optimistic lock; `updateMany` refuses it.
  - `create` refuses the version, the soft-delete field and the actors: importing soft-deleted documents through `create` no longer works, so use `raw`.
  - `update` and `updateMany` refuse `createdAt`, the soft-delete field, the actors and the version, as fields and through any operator (`$set`, `$inc`, `$unset`, `$rename`, `$push`…). `$inc: { version }` is no longer a way out.
  - `updatedAt` can no longer be removed or renamed.
  - The actors come only from `collection.as(actor)`: a `createdBy` or `updatedBy` given explicitly is refused, where it used to be kept.
  - `NewDocumentOf` leaves the stamps the collection keeps out.

## 0.8.0

### Minor Changes

- [#23](https://github.com/softistx/nxgt-data/pull/23) [`c5dfe8a`](https://github.com/softistx/nxgt-data/commit/c5dfe8a007fa410cde33a8fe0c8fddaadf6e0d99) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Typed aggregation helpers: `distinct`, `groupBy` and `populate`
  
  - `collection.distinct(field, filter?, { withDeleted })`: the distinct values
    of a field, typed — an array field gives its elements. It now leaves
    soft-deleted documents out, like every read; the driver's is
    `raw.distinct`.
  - `collection.groupBy(field, { filter, measures, sort, limit, withDeleted })`:
    each group's `key` and `count`, and typed measures — `sum` and `avg` on
    numeric fields, `min` and `max` on any. Largest groups first by default.
  - `collection.populate(documents, relations)`: related documents under each
    relation's name, one query per relation. `{ from, by }` follows a field of
    these documents (a list field gives a list, in its order); `{ from, on }`
    gathers the documents that point back. The related collection reads with
    its own session and soft delete.
  
  The types refuse a non-numeric sum, a measure named `key` or `count`, a
  field that holds no reference, and a relation named after an existing field.

## 0.7.0

### Minor Changes

- [#22](https://github.com/softistx/nxgt-data/pull/22) [`174eb4c`](https://github.com/softistx/nxgt-data/commit/174eb4c39d2e4979af9fcef73cdb17f39732dbcf) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `connectMongo(uri, options)`: one `MongoClient` shared per URI
  
  Every call with the same URI shares a client, connected once even when the
  calls race, and gets its own `MongoConnection` (`client`, `db`, `ping`,
  `close`, `await using`). The client closes with its last connection, so one
  module closing its own does not cut the others off. A second call with other
  options throws without repeating the URI. A failed connect is forgotten, so
  the next call retries. `ping({ timeoutMS })` answers `{ ok, latencyMs }` or
  `{ ok: false, error }` and never throws. `closeMongo()` closes every client at
  shutdown; nothing listens to signals for you.

### Patch Changes

- [#20](https://github.com/softistx/nxgt-data/pull/20) [`ec2c664`](https://github.com/softistx/nxgt-data/commit/ec2c6640275dbddc28fcdaf1c669ab79fea9a5d1) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Internal: `src/collection/` is split into subject folders (`operations/`,
  `hooks/`, `changes/`). Nothing public moved: the exports, their types and
  their behaviour are unchanged, and the test counts are the same on both
  sides.

## 0.6.0

### Minor Changes

- [#18](https://github.com/softistx/nxgt-data/pull/18) [`af56ef9`](https://github.com/softistx/nxgt-data/commit/af56ef9884bdeb8962a0cfc2a098c693d8025ba5) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `collection.onChange`: a typed subscription to a collection's changes
  
  `users.onChange(handler, { events, filter, withDeleted, startAfter, onError,
  retries })` listens until `close()` — or `await using` — and hands over
  `create`, `update`, `delete` and `restore` changes typed by the schema. A soft
  delete arrives as a `delete` with `hard: false`, and a restore as a
  `restore`; updates to soft-deleted documents are left out unless
  `withDeleted`. `filter` is a filter on the documents, keyed on the schema's
  fields.
  
  Changes are handed over one at a time, in order. The driver resumes on its
  own after a dropped connection; when it gives up, the stream is reopened from
  the last token it held, so nothing is missed while the process is up. A
  change's `resumeToken` — typed `ResumeToken`, so an id is not taken for one —
  passed back as `startAfter`, picks up after a restart.
  The document is the exact post-image when the collection keeps them
  (`options.changeStreamPreAndPostImages`), and `before` is the pre-image.
  
  Errors go to `onError`; without it, the first one closes the subscription and
  rejects `closed`. `ready` rejects when the subscription fails before it ever
  opened. A handler may `close()` its own subscription.

## 0.5.0

### Minor Changes

- [#16](https://github.com/softistx/nxgt-data/pull/16) [`1616f15`](https://github.com/softistx/nxgt-data/commit/1616f1548f679d62fc1b6f09a1f4efe6c26c0e75) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Hooks around the writes, typed by the schema
  
  `getCollection(db, users, { hooks: { beforeCreate, afterDelete, … } })` runs
  hooks around `create`, `createMany` (once per document), `update`,
  `updateMany`, `delete`/`hardDelete`, `deleteMany`/`hardDeleteMany` and
  `restore`. A `before` hook gets what is about to be written — `{ values }`,
  `{ id, patch }`, `{ filter }` — and may return a replacement of the same shape
  or throw to stop the write; an `after` hook gets the document or the count.
  Every hook gets the operation, the collection the write runs on (session and
  actor included), the session and the actor; the delete hooks also say whether
  the delete is hard. `hooks` takes an array of sets, run in order, and
  `withSession` and `as` keep them. `restore`'s hooks are only typed on a collection
  whose definition soft deletes. An empty filter is refused before any hook
  runs, so a hook that narrows the filter cannot turn `deleteMany({})` into a
  delete of everything it can reach.
  
  `getCollection` now infers its types from the definition alone. It used to
  read them from the options too, which let a hook set typed for another
  collection widen them until it fit.

## 0.4.0

### Minor Changes

- [#14](https://github.com/softistx/nxgt-data/pull/14) [`170615a`](https://github.com/softistx/nxgt-data/commit/170615aae3e3c456151c0a659fb55042a640dda6) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Stamps are options of `defineCollection`, and collections carry MongoDB's own options
  
  **Breaking.** The four spread helpers are gone. A field added by hand was only
  a field — spreading `...softDelete()` never made `delete` soft — so the stamps
  became options that add their fields to the schema *and* turn the behaviour on.
  
  ```ts
  // before
  schema: z.object({ _id: id(), email: z.email(), ...timestamps(), ...softDelete() }),
  
  // now
  schema: z.object({ _id: id(), email: z.email() }),
  timestamps: true,
  softDelete: true,
  ```
  
  | removed | replaced by |
  | --- | --- |
  | `...timestamps()` | `timestamps: true` |
  | `...softDelete()` | `softDelete: true` |
  | `...optimisticLock()` | `optimisticLock: true` |
  | `...actors(type?)` | `actors: true` or `actors: { type }` |
  | `stampsOf(schema)` | `definition.stamps` |
  
  Each option is `true`, `false`, or an object naming its fields one by one —
  `softDelete: { deletedAt: 'removedAt' }`, `actors: { createdBy: 'openedBy',
  deletedBy: false }`. Inside that object an absent key means on under its
  default name; only `false` turns a field off. The name then follows
  everywhere: the document type, the `$jsonSchema` validator, the field `delete`
  writes, and the fields an index may be keyed on — indexing `deletedAt` on a
  collection that renamed it no longer compiles. The single-field builders
  (`timestampField`, `deletedAtField`, `versionField`, `actorFieldOf`) stay, for
  a field with no behaviour attached.
  
  `ActorOf` now reads the actor's type under the name the option gave it. It was
  looking for a literal `createdBy`, so a renamed actor field resolved to `never`
  and made `as()` uncallable — silently, since that compiles.
  
  **MongoDB's own collection options** are part of the definition:
  `options: { capped: { size, max }, timeseries: { timeField, metaField },
  collation, clusteredIndex, expireAfterSeconds, changeStreamPreAndPostImages }`,
  keyed on the schema's fields where they name one. `capped` is one object rather
  than three sibling keys, because the server refuses `capped` without a `size`.
  `sync` creates the collection with them, changes the few `collMod` accepts, and
  throws on the rest naming the option, the live value and the wanted one;
  `dryRun` lists every difference instead. Only what the definition asks for is
  compared, because MongoDB fills its own defaults into `collation` and
  `timeseries` and an equality check would report a difference on every run.
  A time-series collection gets no validator — MongoDB refuses one — so
  `validation.level` defaults to `'off'` there and asking for another throws
  where the definition is written.
  
  **`syncAll(db)`** syncs every collection `defineCollection` has built, with no
  list to keep: importing the module that defines one registers it.
  **`getCollection(db, def, { autoSync: true })`** syncs once per database before
  the first operation, for tests and development — `resetAutoSync(db)` forgets
  it, which a suite that drops its database between cases needs.

## 0.3.1

### Patch Changes

- [#12](https://github.com/softistx/nxgt-data/pull/12) [`8ecab7a`](https://github.com/softistx/nxgt-data/commit/8ecab7a858201e1c63bf7e86a2fd394d169c0131) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Internal: a collection is now assembled from modules instead of one factory.
  
  Nothing public moved — every export, every signature and every behaviour is
  what 0.3.0 shipped, and the same 144 tests pass on both sides of the change.
  
  `getCollection` was one 583-line file whose `build()` function held 487 of
  them: a closure over a dozen variables with twenty functions inside it. It is
  now a `CollectionContext` of plain resolved data, passed as the first argument
  to functions that live in `filters.ts`, `documents.ts`, `reads.ts`,
  `writes.ts` and `paginate.ts`. The factory that is left resolves the database,
  assembles the surface and proxies the driver's own collection, and nothing
  else; the largest function in the folder is now 66 lines.
  
  `withSession` and `as` still rebuild the collection with one option changed,
  exactly as before.
  
  The one thing this tidies in passing: `delete` and `deleteMany` built the
  soft-delete update separately, and now share it.

## 0.3.0

### Minor Changes

- [#10](https://github.com/softistx/nxgt-data/pull/10) [`0c30a0a`](https://github.com/softistx/nxgt-data/commit/0c30a0ac4fca03b79da1a20d7c0617bd7afc2018) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Collections rather than repositories, with the driver's own methods on the same
  object — and a good deal more of the schema actually checked by the compiler.
  
  **Breaking.** `createRepository` and the `Repository` type are gone, replaced by
  `getCollection` and `TypedCollection`. To migrate: `createRepository(db, def)`
  becomes `getCollection(db, def)`, `.with(session)` becomes
  `.withSession(session)`, and `.collection` — the driver's collection — becomes
  `.raw`. `RepositoryOptions` is `CollectionOptions`.
  
  What you get back is no longer a wrapper standing in front of the driver: it is
  this package's methods **and** the driver's `Collection`, on one object.
  `aggregate`, `watch`, `bulkWrite`, `distinct`, `collectionName` are all there
  directly. Three names are defined by both and this package's win, because a
  filter that came out empty must not rewrite a collection: `count`, `updateMany`
  and `deleteMany` return a number and require a filter. The driver's own stay
  reachable on `raw`, which is also the way out for an update operator this
  package does not name.
  
  `getCollection` takes a `Db` or a `MongoClient` — with a client, the database
  is the URI's, or the one named in `{ db }`. It does not take a session, because
  a session does not expose its client: the driver marks that field internal and
  keeps it out of its public types, so reading it would be a bet on a private
  field. `withSession` is how a collection joins a transaction.
  
  **The typing is considerably stricter**, which is the other half of this
  release. Measured on twelve mistakes that a user of 0.2.0 could make, seven got
  past the compiler; all seven are now compile errors: `sort` and `projection` on
  a field that does not exist, a projection that is neither 0, 1 nor an operator,
  `$set` on an unknown field or with the wrong type, and an actor of any type at
  all — `as()` now takes what the schema declares for `createdBy`, and a
  collection that stamps no actor has no `as()` to call. The update operators are
  declared by this package rather than taken from the driver, whose `UpdateFilter`
  is intersected with `Document` and therefore accepts every key; `$inc` and
  `$mul` want a numeric field, `$push` and `$addToSet` an array field and its
  element type. What stays unchecked, on purpose: the tail of a dotted path, and
  `filter`, which remains the driver's `Filter`.

## 0.2.0

### Minor Changes

- [#8](https://github.com/softistx/nxgt-data/pull/8) [`3aeeb5e`](https://github.com/softistx/nxgt-data/commit/3aeeb5edcb3f4b821ac355c33050ffa4c7f6b987) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Index keys are typed by the schema, documents carry `id`, and ids arrive from
  strings safely.
  
  `defineCollection`'s indexes were typed as the driver types them, which is
  `{ [key: string]: IndexDirection }` — every key accepted, nothing completed and
  a misspelt field only discovered when the index silently indexed nothing. They
  are now keyed on the schema's own fields, so an editor completes them and
  `{ key: { emial: 1 } }` does not compile. A path into a field,
  `{ key: { 'address.city': 1 } }`, is still allowed: that is how MongoDB indexes
  a nested key, and there is no honest way to check the tail of a path.
  
  Every document a repository gives back now has `id`, its `_id` as a string.
  It is computed rather than stored — the collection still holds `_id` alone —
  and it is enumerable, so `JSON.stringify` and a spread carry it and a handler
  can return the document unchanged. It is no field of the document, so a filter
  or a patch keyed on it does not compile, and writing a document that was read
  back drops it again rather than letting the validator refuse it. A schema that
  declares an `id` of its own keeps that one.
  
  New helpers turn a string into an `ObjectId`: `toObjectId`, which throws the
  new `InvalidIdError`, `tryObjectId`, which answers `undefined`, `toObjectIds`
  for a `$in` filter, `isValidObjectId` and `isObjectIdString`, and
  `objectIdParam()`, a Zod schema for a route's parameters. They exist because
  `new ObjectId(undefined)` does not throw — it invents a fresh id, and a
  parameter that never arrived then matches nothing instead of failing.

## 0.1.0

### Minor Changes

- [#6](https://github.com/softistx/nxgt-data/pull/6) [`835971d`](https://github.com/softistx/nxgt-data/commit/835971d11ea47d3bffaf368db799d9a42421a56b) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `@nxgt/mongo`: a typed MongoDB collection from one Zod schema.
  
  The schema is the single source. `z.output` types every read and `z.input`
  every write, and the same schema becomes the collection's `$jsonSchema`
  validator — which is not a mechanical conversion: MongoDB rejects `$ref`,
  `$schema`, `default`, `format` and `id`, has no `integer` type, and treats a
  keyword it does not know as an error rather than ignoring it.
  `toMongoJsonSchema` inlines every `$ref`, keeps only the keywords MongoDB
  knows, and maps `integer` onto the BSON types a whole number actually arrives
  as.
  
  `syncCollection` creates the collection, writes the validator when it changed
  and brings the indexes in line, idempotently and with a `dryRun`.
  `createRepository` gives typed reads and writes by `_id` or by filter, offset
  and cursor pagination, soft delete, optimistic locking through a `version`
  field, and audit stamps from `repository.as(actor)`. `withTransaction` runs a
  callback in a transaction and joins one that is already open, since MongoDB
  has no savepoints.
  
  MongoDB's errors arrive as `NotFoundError`, `ConflictError`, `ValidationError`,
  `OptimisticLockError` and `DataError`, so an application never reads a numeric
  code — and a duplicate key is the same `ConflictError` whether it came from a
  single write, which carries `keyPattern` and `keyValue`, or from a bulk one,
  which carries neither.
  
  The driver, `mongodb` (>=7), and `zod` (>=4.6.5) are peer dependencies.
