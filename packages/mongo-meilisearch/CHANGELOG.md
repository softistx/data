# @softistx/mongo-meilisearch

## 0.8.3

### Patch Changes

- [#561](https://github.com/softistx/data/pull/561) [`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change.
- Updated dependencies [[`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d)]:
  - @softistx/meilisearch@0.7.3
  - @softistx/mongo@0.38.1

## 0.8.2

### Patch Changes

- Updated dependencies [[`5bf5344`](https://github.com/softistx/data/commit/5bf53445a472547f813e97fbb18d7887b3abd740)]:
  - @softistx/mongo@0.38.0

## 0.8.1

### Patch Changes

- Updated dependencies [[`78155be`](https://github.com/softistx/data/commit/78155bee3fc786738c3edb34ebeff9876fe8b493)]:
  - @softistx/mongo@0.37.0

## 0.8.0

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

### Patch Changes

- Updated dependencies [[`042e6cf`](https://github.com/softistx/data/commit/042e6cff5c47591eefc4655c114f87ce22d7895e)]:
  - @softistx/mongo@0.36.0

## 0.7.3

### Patch Changes

- Updated dependencies [[`f8c3c51`](https://github.com/softistx/data/commit/f8c3c511dda443cfa48e00ac65aab221524e2f1c)]:
  - @softistx/mongo@0.35.0

## 0.7.2

### Patch Changes

- Updated dependencies [[`22bb266`](https://github.com/softistx/data/commit/22bb26678b106e5a5ed725c3533fca95657ed8ed)]:
  - @softistx/mongo@0.34.0

## 0.7.1

### Patch Changes

- Updated dependencies [[`f39a7e9`](https://github.com/softistx/data/commit/f39a7e9f7d69a8ee5f8164941fdf443010af7bda)]:
  - @softistx/mongo@0.33.0

## 0.7.0

### Minor Changes

- [`769b7b2`](https://github.com/softistx/data/commit/769b7b2413daccdad35a94e08548212bc308b84a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Support MongoDB 9.0: the `mongodb` peer is now `>=7.6.0 <8` (the first driver that fully supports 9.0), and the specs run on 9.0.8. `sync` no longer sees an index the server reports with `collation: { locale: 'simple' }` as changed and rebuilt, and `onChange` resuming after an election (11602) is covered by a spec. Supported servers: 8.0, 8.3 and 9.0.
  
  `@softistx/mongo-backup` also copes with 9.0: an incremental backup no longer replays `temp` in a collection's creation (9.0 refuses it), and refuses a time-series collection by listing the collections, since 9.0 streams no event for its creation.

### Patch Changes

- Updated dependencies [[`769b7b2`](https://github.com/softistx/data/commit/769b7b2413daccdad35a94e08548212bc308b84a)]:
  - @softistx/mongo@0.32.0

## 0.6.6

### Patch Changes

- [#470](https://github.com/softistx/data/pull/470) [`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Publish on npmjs with public access: no token or scope mapping is needed to install.
- Updated dependencies [[`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528)]:
  - @softistx/meilisearch@0.7.2
  - @softistx/mongo@0.31.1

## 0.6.5

### Patch Changes

- Updated dependencies [[`f847455`](https://github.com/softistx/nxgt-data/commit/f847455de1b0700fdf3a155a12d4e1d906484877)]:
  - @softistx/mongo@0.31.0

## 0.6.4

### Patch Changes

- [#442](https://github.com/softistx/nxgt-data/pull/442) [`4e84325`](https://github.com/softistx/nxgt-data/commit/4e84325dafe9459eb6a2073ab7fbfcb888f7f1dc) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `@softistx/mongo` and `@softistx/mongo-meilisearch` are now public on npmjs (`publishConfig` points at `https://registry.npmjs.org`, `access: public`). Install them with `bun add @softistx/mongo`; no registry setting or token is needed any more. The code and the API are unchanged. The previous versions (`@softistx/mongo` 0.30.0, `@softistx/mongo-meilisearch` 0.6.3) were never published to a registry, so this is the first npmjs release carrying the `UriConflictError` change.
- Updated dependencies [[`4e84325`](https://github.com/softistx/nxgt-data/commit/4e84325dafe9459eb6a2073ab7fbfcb888f7f1dc), [`4e84325`](https://github.com/softistx/nxgt-data/commit/4e84325dafe9459eb6a2073ab7fbfcb888f7f1dc)]:
  - @softistx/meilisearch@0.7.1
  - @softistx/mongo@0.30.1

## 0.6.3

### Patch Changes

- Updated dependencies [[`68bc50a`](https://github.com/softistx/nxgt-data/commit/68bc50aa1cea4df8dc8b21f6f8e5a3e541a4b57c)]:
  - @softistx/mongo@0.30.0

## 0.6.2

### Patch Changes

- Updated dependencies [[`ea87cc4`](https://github.com/softistx/nxgt-data/commit/ea87cc4a2cc12ab4c758f29dea6608398237e233)]:
  - @softistx/mongo@0.29.0

## 0.6.1

### Patch Changes

- Updated dependencies [[`140a33f`](https://github.com/softistx/nxgt-data/commit/140a33ffe02b91fdb4e48006a131fa055f9aac96)]:
  - @softistx/mongo@0.28.0

## 0.6.0

### Minor Changes

- [#344](https://github.com/softistx/nxgt-data/pull/344) [`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The package moved from `@nxgt/mongo-meilisearch` (npm) to `@softistx/mongo-meilisearch` on GitHub Packages, private. Nothing in the API changed: replace `@nxgt/mongo-meilisearch` with `@softistx/mongo-meilisearch` in your imports and `package.json`, and add the `@softistx` scope to `bunfig.toml` with a token that has `read:packages`. `@nxgt/mongo-meilisearch` gets no new version.

### Patch Changes

- Updated dependencies [[`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9), [`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9)]:
  - @softistx/meilisearch@0.7.0
  - @softistx/mongo@0.27.0

## 0.5.9

### Patch Changes

- Updated dependencies [[`389e43d`](https://github.com/softistx/nxgt-data/commit/389e43d3d7fdedb1069ac4599b5f7b2ea44f7133)]:
  - @nxgt/mongo@0.26.0

## 0.5.8

### Patch Changes

- Updated dependencies [[`20f159c`](https://github.com/softistx/nxgt-data/commit/20f159c547a1ab798c96f892b62e7fa30034e37c), [`0a4650c`](https://github.com/softistx/nxgt-data/commit/0a4650c15e5ad495fb5256412a1c7c0e30b5870a), [`a9374d4`](https://github.com/softistx/nxgt-data/commit/a9374d4e82ff343b332a281f5119b7598f5df05d)]:
  - @nxgt/mongo@0.25.0

## 0.5.7

### Patch Changes

- Updated dependencies [[`73f0552`](https://github.com/softistx/nxgt-data/commit/73f05527bbfba76b13d559fce19e02df7db43e4a)]:
  - @nxgt/mongo@0.24.0

## 0.5.6

### Patch Changes

- Updated dependencies [[`abb0105`](https://github.com/softistx/nxgt-data/commit/abb010500c5ae4e3764d26c682fa507253ae098f)]:
  - @nxgt/mongo@0.23.0

## 0.5.5

### Patch Changes

- Updated dependencies [[`f765424`](https://github.com/softistx/nxgt-data/commit/f765424bbab44c246ce172bc2626299730732c75)]:
  - @nxgt/mongo@0.22.0

## 0.5.4

### Patch Changes

- Updated dependencies [[`9624d5e`](https://github.com/softistx/nxgt-data/commit/9624d5ed25c98de8231b0ec3a57f5478bc5b1287)]:
  - @nxgt/mongo@0.21.0

## 0.5.3

### Patch Changes

- Updated dependencies [[`aa112a3`](https://github.com/softistx/nxgt-data/commit/aa112a302a5aa3047c64df105ff25dab39152473)]:
  - @nxgt/mongo@0.20.0

## 0.5.2

### Patch Changes

- [#199](https://github.com/softistx/nxgt-data/pull/199) [`8a288ae`](https://github.com/softistx/nxgt-data/commit/8a288ae71d014c5637cf2ddb8a83053a8a3b6292) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Accept TypeScript 7 as a peer: the `typescript` peer range is now `^6.0.3 || ^7.0.0`.
- Updated dependencies [[`8a288ae`](https://github.com/softistx/nxgt-data/commit/8a288ae71d014c5637cf2ddb8a83053a8a3b6292)]:
  - @nxgt/meilisearch@0.6.3
  - @nxgt/mongo@0.19.3

## 0.5.1

### Patch Changes

- [#197](https://github.com/softistx/nxgt-data/pull/197) [`0895cc1`](https://github.com/softistx/nxgt-data/commit/0895cc1735181ba6ee624534b052f794d801433a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The declaration files now import each other with a `.js` extension, so a project with `moduleResolution: "nodenext"` (or `node16`) sees every export. Before, a name re-exported through a relative module was missing there (TS2305), as `@nxgt/mongo`'s were.
- Updated dependencies [[`0895cc1`](https://github.com/softistx/nxgt-data/commit/0895cc1735181ba6ee624534b052f794d801433a)]:
  - @nxgt/meilisearch@0.6.2
  - @nxgt/mongo@0.19.2

## 0.5.0

### Minor Changes

- [#178](https://github.com/softistx/nxgt-data/pull/178) [`f7e6679`](https://github.com/softistx/nxgt-data/commit/f7e66790eef01e5beb26c9d6f603dd835b3c185e) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The search over several collections of `@nxgt/mongo-search-kit` is now in this package. New exports: `createSearchSyncs(mongo, config)`, which takes what `@nxgt/mongo`'s `openMongo` returned and one entry per collection — an index and a transform, under the key the Mongo wires that collection under — and gives `syncs`, `state()`, `syncIndexes()`, `reindexAll()` and a `start()` that resolves once every sync is hearing changes, into a `RunningSearchSyncs` with `running`, `failed`, `flush()` and `close()`. Each collection's sync is the `createSearchSync` this package already had, unchanged. The types come with it: `SearchSyncs`, `RunningSearchSyncs`, `SearchSyncsConfig`, `SearchSyncEntry`, `IndexMap`, `SoleCollections` and `ByKey`. It is what `@nxgt/mongo-search-kit` shipped, renamed: `createSearchKit` is `createSearchSyncs`, `SearchKit` is `SearchSyncs`, `RunningSearchKit` is `RunningSearchSyncs`, `SearchConfig` is `SearchSyncsConfig` and `SearchEntry` is `SearchSyncEntry`. The messages follow: they begin `createSearchSyncs:` (the type-level refusal too, which began `mongo-search-kit:`), and the ones that named the object read `this Mongo holds N databases … Build one \`createSearchSyncs\` per database` and `this Mongo wires no collection called "…"`. The guides, the troubleshooting entries and the roadmap moved here with it. Nothing existing changes; `@nxgt/mongo` 0.19.0 or later is needed for the `Mongo` type it takes.

### Patch Changes

- Updated dependencies [[`a744fd6`](https://github.com/softistx/nxgt-data/commit/a744fd6b3e6f1aa2d56ebefeb7bf3429c342b2b3)]:
  - @nxgt/mongo@0.19.1

## 0.4.4

### Patch Changes

- Updated dependencies [[`3b60d9a`](https://github.com/softistx/nxgt-data/commit/3b60d9aa2fabedf7984666299809780100fe32c4)]:
  - @nxgt/mongo@0.19.0

## 0.4.3

### Patch Changes

- [#143](https://github.com/softistx/nxgt-data/pull/143) [`85573aa`](https://github.com/softistx/nxgt-data/commit/85573aa3af6ac1863bd87a68f0fc5fda90c000bb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Build and type-check under a stricter `tsconfig` — `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals` and the rest — so the published declarations compile under any of them in an application. One thing the built JavaScript does differently: class fields are defined as JavaScript defines them (`useDefineForClassFields`), so an error's fields are its own properties from construction, listed in the order they are declared. Their values are unchanged, and `GuardError.retryAfter` is still absent when it was not given.
- Updated dependencies [[`85573aa`](https://github.com/softistx/nxgt-data/commit/85573aa3af6ac1863bd87a68f0fc5fda90c000bb), [`85573aa`](https://github.com/softistx/nxgt-data/commit/85573aa3af6ac1863bd87a68f0fc5fda90c000bb), [`85573aa`](https://github.com/softistx/nxgt-data/commit/85573aa3af6ac1863bd87a68f0fc5fda90c000bb)]:
  - @nxgt/meilisearch@0.6.1
  - @nxgt/mongo@0.18.2

## 0.4.2

### Patch Changes

- Updated dependencies [[`3bf3ff2`](https://github.com/softistx/nxgt-data/commit/3bf3ff2e456676230d16299b2bd64d94a06239ac)]:
  - @nxgt/mongo@0.18.0

## 0.4.1

### Patch Changes

- Updated dependencies [[`eb3b08b`](https://github.com/softistx/nxgt-data/commit/eb3b08b813d34ede282b8d2cd3b5e2ed5ea018f3)]:
  - @nxgt/meilisearch@0.6.0

## 0.4.0

### Minor Changes

- [#111](https://github.com/softistx/nxgt-data/pull/111) [`e7a01bd`](https://github.com/softistx/nxgt-data/commit/e7a01bdf4de659601638506b12fff7e80e5bb298) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A `RUNNING` the lease refuses now says who holds the name and until when as fields, not only in its message, so a standby waits exactly for the holder instead of a fixed time. `SearchSyncError` gains `holder: string | undefined` — the holder as that process described itself, `host:pid:<ObjectId>`, a label for a log rather than a value to parse — and `expiresAt: Date | undefined`, read from the lease document and so on MongoDB's clock; `SearchSyncErrorOptions` takes both. The names and types are those of `@nxgt/mongo`'s `MigrationLockedError`. Both are `undefined` on every other code, on the `RUNNING` a sync object gives when it is already following in this process — the name is its own, renewed while it follows, so there is nothing to wait for but its `close()` — and when the holder let go before its lease could be read. The messages are unchanged. A live holder renews its lease every third of `leaseMs`, so a start at `expiresAt` can be refused again with a later one; a dead holder is taken over as soon as its lease lapses. The README, the guide on following changes and the troubleshooting entry give the standby loop that waits for it.
  
  `@nxgt/mongo-search-kit` passes the error through unchanged, as before; its docs now say the fields are there, its troubleshooting entry's standby loop waits for `expiresAt`, and its introduction names the sync's field as `sync`, which it had called `name`.

### Patch Changes

- Updated dependencies [[`bfd860d`](https://github.com/softistx/nxgt-data/commit/bfd860df7786793e6b3e7aabbbdefbcf202f37e3), [`a359770`](https://github.com/softistx/nxgt-data/commit/a359770dfd1046b5d9f1e8a449c207ceccd97ed7)]:
  - @nxgt/meilisearch@0.5.0

## 0.3.2

### Patch Changes

- [#103](https://github.com/softistx/nxgt-data/pull/103) [`4373d63`](https://github.com/softistx/nxgt-data/commit/4373d63297e3614bb69d738c47747d986db04d09) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A `TASK_FAILED` `SearchIndexError` no longer copies Meilisearch's sentence into its message. That sentence quotes the filter a `deleteByFilter` sent, or the document id an `add` was refused, and a message reports a shape, never a value. The message now holds the task's uid, the call you made, the index and Meilisearch's error code, and nothing else — `Task 7 (deleteByFilter) on index "movies" failed: invalid_document_filter`. The sentence is still on `cause` and on `task.error`.
  
  **The message text changes.** Before, it was `Task 7 (documentDeletion) on index "movies" failed: ` followed by the server's sentence; a canceled task ended with `: it was canceled`, and now ends at `canceled`. The parentheses now name the call — `add`, `addInBatches`, `update`, `updateInBatches`, `delete`, `deleteByFilter`, `deleteAll`, `sync` or `rebuild` — instead of the task type, which stays on `task.type`. Anything that matched on the old text should match on `code` and `task.error.code` instead.
  
  The two bridges' `SearchSyncError` messages end with that message, so they change the same way: `Search sync "articles:articles" failed removing documents: Task 0 (delete) on index "articles" failed: index_not_found`. Their troubleshooting pages are updated to the new headings.
- Updated dependencies [[`528be97`](https://github.com/softistx/nxgt-data/commit/528be97359691b5bfe8f0ad08f09e0fc525e9115), [`4373d63`](https://github.com/softistx/nxgt-data/commit/4373d63297e3614bb69d738c47747d986db04d09), [`77e7140`](https://github.com/softistx/nxgt-data/commit/77e7140570a540ba3ed66edb0d9cc98b4a23ccfc)]:
  - @nxgt/mongo@0.17.1
  - @nxgt/meilisearch@0.4.1

## 0.3.1

### Patch Changes

- Updated dependencies [[`c065f43`](https://github.com/softistx/nxgt-data/commit/c065f430bdc41923fb8562cd348a27d396b11703), [`348c1f3`](https://github.com/softistx/nxgt-data/commit/348c1f3672f2a596abecaa1a7d08dcdf04a55696)]:
  - @nxgt/meilisearch@0.4.0

## 0.3.0

### Minor Changes

- [#91](https://github.com/softistx/nxgt-data/pull/91) [`e780c55`](https://github.com/softistx/nxgt-data/commit/e780c55369210697254b47043b92fc4efec25af4) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A lease on each sync name, so two processes can no longer follow the same name side by side.
  
  `start()` takes it before anything else, and `reindex()` called on its own takes it for as long as it runs. It is one document in the state collection (`_id: { lease: <name> }`), timed by the server's clock, and renewed every third of the new `leaseMs` option (default `30000`). A second process gets `SearchSyncError` `RUNNING`, naming the holder and when its lease lapses. A process that dies leaves the name taken until then, and the next `start` takes it over. `close()` resolves once the lease is let go.
  
  A running sync whose renewal finds the lease someone else's stops, and `closed` rejects with the new code `LEASE_LOST`. A `reindex()` or a `start()` still reindexing rejects with it too, and checks the lease with the server before it removes documents or records a resume point, so it never undoes what the new holder did. A `switch` over `SearchSyncErrorCode` that is exhaustive gains a case to handle.
  
  No new privilege: the lease lives in the collection the resume point already uses.

### Patch Changes

- Updated dependencies [[`c4069fc`](https://github.com/softistx/nxgt-data/commit/c4069fcdddc6efb3e74ec352f42c094a7d285fb1)]:
  - @nxgt/meilisearch@0.3.0

## 0.2.0

### Minor Changes

- [#70](https://github.com/softistx/nxgt-data/pull/70) [`1f99fcb`](https://github.com/softistx/nxgt-data/commit/1f99fcb8bbf37e6af9cc19a0b919c9c7d6a9a893) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A transform that gives back something that is not a document has its own code.
  
  ```ts
  const error = await sync.reindex().catch((e: unknown) => e);
  // SearchSyncError: Search sync "articles:articles": transform gave a string
  //   for the document 6721…. It must give a document to index, or null to
  //   keep it out.
  //   code: 'NOT_A_DOCUMENT'
  ```
  
  `SearchSyncErrorCode` gains `NOT_A_DOCUMENT`. It used to be a bare
  `TypeError`, which `failed()` wrapped as `FAILED` — the code that means
  "anything else" — so a transform written wrong and a Meilisearch outage were
  the same code, and telling them apart meant reading the sentence. It now
  names the sync and the document, beside `ID_MISMATCH`, which already did.
  
  The message reports the **shape** of what came back, never its value: a
  transform is handed whole documents, and what it returns can hold anything
  they held.

### Patch Changes

- Updated dependencies [[`1f99fcb`](https://github.com/softistx/nxgt-data/commit/1f99fcb8bbf37e6af9cc19a0b919c9c7d6a9a893), [`1f99fcb`](https://github.com/softistx/nxgt-data/commit/1f99fcb8bbf37e6af9cc19a0b919c9c7d6a9a893), [`1f99fcb`](https://github.com/softistx/nxgt-data/commit/1f99fcb8bbf37e6af9cc19a0b919c9c7d6a9a893)]:
  - @nxgt/meilisearch@0.2.0
  - @nxgt/mongo@0.17.0

## 0.1.8

### Patch Changes

- Updated dependencies [[`2e63c80`](https://github.com/softistx/nxgt-data/commit/2e63c80a3530fb5cc600c2deb2ddc1d1b68bfd19)]:
  - @nxgt/mongo@0.16.0

## 0.1.7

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
- Updated dependencies [[`5c5aa1d`](https://github.com/softistx/nxgt-data/commit/5c5aa1d8b8902c25e9a6a8a12b1ce44834c943f6)]:
  - @nxgt/meilisearch@0.1.1
  - @nxgt/mongo@0.15.1

## 0.1.6

### Patch Changes

- Updated dependencies [[`b4f07aa`](https://github.com/softistx/nxgt-data/commit/b4f07aa4c497bec08297a0c4bd9cb0ea57ccc682)]:
  - @nxgt/mongo@0.15.0

## 0.1.5

### Patch Changes

- Updated dependencies [[`a6cac9b`](https://github.com/softistx/nxgt-data/commit/a6cac9bf5f22c44c9b6e1b211ae8946e4658cad3)]:
  - @nxgt/mongo@0.14.0

## 0.1.4

### Patch Changes

- Updated dependencies [[`9117fff`](https://github.com/softistx/nxgt-data/commit/9117fffc1897452d1503c814fc878dbd8082286e)]:
  - @nxgt/mongo@0.13.0

## 0.1.3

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
- Updated dependencies [[`6f08b69`](https://github.com/softistx/nxgt-data/commit/6f08b6905b7b73d29afbb99cd7e87b7054f3e3c5)]:
  - @nxgt/mongo@0.12.1

## 0.1.2

### Patch Changes

- Updated dependencies [[`5012472`](https://github.com/softistx/nxgt-data/commit/5012472fdcbb374961b2d604303c9f732da69114)]:
  - @nxgt/mongo@0.12.0

## 0.1.1

### Patch Changes

- [#35](https://github.com/softistx/nxgt-data/pull/35) [`7d5e04c`](https://github.com/softistx/nxgt-data/commit/7d5e04cb3dfb62085d397e95f5e703269df3fa89) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Corrects the published peer range on `@nxgt/mongo`: 0.1.0 asked for `^0.10.0`, which has no `position` on a change subscription — the token this package records while a collection is quiet. It asks for `^0.11.0`, the version it is built against.

## 0.1.0

### Minor Changes

- [#33](https://github.com/softistx/nxgt-data/pull/33) [`21fbb04`](https://github.com/softistx/nxgt-data/commit/21fbb04e6a4b895027e9bd0e80ec2a5338a56619) Thanks [@SteveGT96](https://github.com/SteveGT96)! - First release: `createSearchSync` keeps a Meilisearch index in step with a MongoDB collection — a transform typed by both definitions (`null` keeps a document out), `reindex`, and `start`, which follows the collection's changes in batches and resumes from a point recorded in MongoDB, reindexing when the server's history no longer reaches it. A quiet collection's resume point is kept fresh by recording where the stream is every `positionIntervalMs`. Errors are `SearchSyncError`, with the codes `HISTORY_LOST`, `ID_MISMATCH`, `RUNNING` and `FAILED`.
