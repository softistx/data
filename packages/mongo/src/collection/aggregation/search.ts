/** What `$meta` reads a search stage's score from. */
export type ScoreMeta =
	| 'searchScore'
	| 'vectorSearchScore'
	| 'score'
	| 'searchScoreDetails'
	| 'scoreDetails';

/**
 * A result document with its relevance score added under `K`: what
 * `withScore` writes. Give it to `aggregateRead` as the result type.
 *
 * ```ts
 * const hits = await articles.aggregateRead<Scored<ReadDocumentOf<typeof articles.definition>>>([
 * 	{ $search: { index: 'articles_text', text: { query: 'mongo', path: 'title' } } },
 * 	withScore('searchScore'),
 * ]);
 * hits[0]?.score; // number
 * ```
 */
export type Scored<Doc, K extends string = 'score'> = Doc & {
	[P in K]: number;
};

/** The `$addFields` stage `withScore` builds, typed by the name it writes. */
export type ScoreStage<K extends string> = {
	$addFields: { [P in K]: { $meta: ScoreMeta } };
};

/**
 * `{ $addFields: { score: { $meta: 'searchScore' } } }`: the score of the
 * `$search` (`'searchScore'`), `$vectorSearch` (`'vectorSearchScore'`),
 * `$scoreFusion` or `$rankFusion` (`'score'`) stage in front of it, written
 * to a field of the result. The field is `score` unless a name is given.
 */
export function withScore<K extends string = 'score'>(
	meta: Extract<ScoreMeta, 'searchScore' | 'vectorSearchScore' | 'score'>,
	as?: K,
): ScoreStage<K> {
	return {
		$addFields: { [as ?? 'score']: { $meta: meta } },
	} as ScoreStage<K>;
}

/** The expression `{ $meta: 'searchScore' }`, for a `$project` or a `$sort`. */
export function scoreMeta(meta: ScoreMeta): { $meta: ScoreMeta } {
	return { $meta: meta };
}
