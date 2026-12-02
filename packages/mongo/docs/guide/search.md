# Search and vector search

`defineCollection({ searchIndexes })` declares the search and vector-search
indexes a collection needs, `sync` puts them on the server, and
[`aggregateRead`](aggregation.md#aggregateread) runs `$search`, `$vectorSearch`,
`$scoreFusion` and `$rankFusion` over the collection's live documents.

They are served by **mongot**, MongoDB's search process: Atlas runs it for you;
a self-managed server needs the Community mongot beside it. The in-memory
server the package's own specs use has none, so this package never needs
mongot to boot — see [A server without mongot](#a-server-without-mongot).

## Declare the indexes

```ts
import { defineCollection, id } from '@softistx/mongo';
import { z } from 'zod';

export const articles = defineCollection({
	name: 'articles',
	schema: z.object({ _id: id(), title: z.string(), body: z.string(), lang: z.string() }),
	softDelete: true,
	searchIndexes: [
		{
			// type: 'search' is the default
			name: 'articles_text',
			definition: {
				mappings: { dynamic: false, fields: { title: { type: 'string' }, body: { type: 'string' } } },
			},
		},
		{
			name: 'articles_vec',
			type: 'vectorSearch',
			definition: {
				fields: [
					// mongot embeds `body` itself (Voyage AI): no vector is stored or sent.
					{ type: 'autoEmbed', path: 'body', model: 'voyage-4' },
					// a field a `$vectorSearch` `filter` may use
					{ type: 'filter', path: 'lang' },
				],
			},
		},
	],
});
```

- `name` is required and unique in the collection: search indexes are found by
  name.
- `type` is `'search'` (default) or `'vectorSearch'`. A vector index needs a
  non-empty `definition.fields`: a `vector` field (you store the embeddings,
  with `numDimensions` and `similarity`), an `autoEmbed` field (mongot embeds
  the text at `path`), and the `filter` fields a query may filter on.
- The `path` of a vector, `autoEmbed` or `filter` field is typed by the schema
  (a field, or `'a.b'`). The `definition` of a `search` index is passed as
  mongot reads it (`mappings`, `analyzer`, `synonyms`, `storedSource`…).
- A mistake here (no name, a duplicate, a wrong type, an empty vector index) is
  a `TypeError` when the collection is defined.

## What `sync` does

```ts
const [report] = await syncCollections(db, [articles]);
report.searchIndexes;
// { created: ['articles_text', 'articles_vec'], updated: [], recreated: [],
//   dropped: [], unchanged: [], unavailable: false }
```

| Situation | What sync does | Report |
| --- | --- | --- |
| index missing | `createSearchIndexes` | `created` |
| same name, other `definition` | `updateSearchIndex`, **in place**: the index keeps serving while the new definition builds | `updated` |
| same name, other `type` | no update can change the type: dropped, then created | `recreated` |
| same definition | nothing | `unchanged` |
| on the server, in no definition | nothing, unless `dropUnknownIndexes: true` | `dropped` |

- **Only what the definition writes is compared.** mongot stores defaults of its
  own (an analyzer, `dynamic: false`); they are never a difference. Arrays are
  compared element for element, in order. A second run sends nothing.
- **A collection that declares no `searchIndexes` is left alone**, its search
  indexes included, even with `dropUnknownIndexes`.
- **Building is asynchronous.** `sync` reports that an index was created or
  updated; mongot builds it in the background, and it is queryable a little
  later. `$search` on an index still building answers fewer results, or none.
- **`dryRun: true`** lists what would be created, updated, recreated or dropped. On a server without mongot it reports `unavailable` too, and `requireSearch` throws there as well.
- Updating in place needs the index to exist already; recreating drops the
  index first, so its queries fail until the new one is built.

## Run a query

```ts
import { getCollection, type ReadDocumentOf, type Scored, withScore } from '@softistx/mongo';

const articlesIn = getCollection(db, articles);
type Hit = Scored<ReadDocumentOf<typeof articles>>;

const hits = await articlesIn.aggregateRead<Hit>([
	{ $search: { index: 'articles_text', text: { query: 'replica set', path: ['title', 'body'] } } },
	{ $limit: 10 },
	withScore('searchScore'),                 // adds `score: { $meta: 'searchScore' }`
]);
hits[0]?.score;                                // number

const similar = await articlesIn.aggregateRead<Scored<ReadDocumentOf<typeof articles>, 'similarity'>>([
	{
		$vectorSearch: {
			index: 'articles_vec',
			path: 'body',
			query: { text: 'how do elections work' },   // autoEmbed: the text, not a vector
			numCandidates: 100,
			limit: 10,
			filter: { lang: 'en' },
		},
	},
	withScore('vectorSearchScore', 'similarity'),
]);
```

`$scoreFusion` and `$rankFusion` combine several searches. Their
`input.pipelines` are checked like a `$facet` branch (no `$out`, no `$merge`):

```ts
await articlesIn.aggregateRead<Hit>([
	{
		$scoreFusion: {
			input: {
				pipelines: {
					text: [{ $search: { index: 'articles_text', text: { query: 'raft', path: 'body' } } }],
					vector: [{ $vectorSearch: { index: 'articles_vec', path: 'body', query: { text: 'raft' }, numCandidates: 100, limit: 20 } }],
				},
				normalization: 'sigmoid',
			},
		},
	},
	{ $limit: 10 },
	withScore('score'),
]);
```

### Soft-deleted documents

These stages must open the pipeline, so the soft-delete `$match` goes **right
after** them instead of first (`withDeleted: true` leaves it out). The search
runs over every document, then the soft-deleted ones are dropped from what it
returned: a page can come back shorter than its `limit`. To keep the page full,
index the soft-delete field as a `filter` field of the vector index and pass
`filter: { deletedAt: null }` to `$vectorSearch` yourself; the `$match` after it
then removes nothing. The same applies to the stage's own `$limit`: put yours
after the stage, as above.

`$out` and `$merge` are refused as everywhere else, at any depth, with a
`WriteStageError`.

### Scores

| Helper | Gives |
| --- | --- |
| `withScore(meta, as = 'score')` | `{ $addFields: { [as]: { $meta: meta } } }`, `meta` being `'searchScore'`, `'vectorSearchScore'` or `'score'` (the fusion stages) |
| `scoreMeta(meta)` | the expression `{ $meta: meta }`, for a `$project` or a `$sort` |
| `Scored<Doc, K = 'score'>` | `Doc & { [K]: number }`, the result type to give `aggregateRead` |

## A server without mongot

- **`sync`** never fails a boot over it. A definition that declares search
  indexes on a server with no mongot is reported
  (`report.searchIndexes.unavailable: true`, nothing created) and the rest of
  the collection is synced. Pass **`requireSearch: true`** for a deploy that
  must not ship without search: it throws a `SearchUnavailableError`.
- **`aggregateRead`** with a search stage on such a server rejects with a
  `SearchUnavailableError` (`code: 'SEARCH_UNAVAILABLE'`, `serverCode: 31082`),
  which a handler can answer 503 by code. `isSearchUnavailable(error)` tests a raw driver error for the same condition.

## Versions

| Server | Search process | Notes |
| --- | --- | --- |
| Atlas | managed | nothing to run |
| 8.3 self-managed | Community mongot **1.70.1 or later** (generally available) | `$search`, `$vectorSearch`, `autoEmbed` |
| 9.0 self-managed | not yet documented by MongoDB (as of 2026-12-02) | this package's driver and syncing support 9.0; check MongoDB's mongot compatibility page before relying on search there |
| 8.0 | none | no search stage: `SearchUnavailableError` |

The package's own specs do not run mongot: the pipeline building and the sync
diff are unit-tested against a stubbed driver, and the in-memory server answers
the "no mongot" path.

## Next

- [Sync](sync.md) — the options and the report.
- [Aggregation](aggregation.md) — `aggregateRead`'s guarantees.
- [Errors](errors.md) — `SearchUnavailableError`.
