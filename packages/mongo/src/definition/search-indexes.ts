import type { Document } from 'mongodb';

/**
 * What a path of a search index may name: a field of the documents, which an
 * editor completes, or a path into one (`'address.city'`).
 */
export type SearchPath<Doc> =
	| (keyof Doc & string)
	| `${keyof Doc & string}.${string}`;

/** A vector field: the embeddings are stored in the documents. */
export interface VectorField<Doc = Document> {
	type: 'vector';
	path: SearchPath<Doc>;
	numDimensions: number;
	similarity: 'cosine' | 'euclidean' | 'dotProduct';
	quantization?: 'none' | 'scalar' | 'binary';
	hnswOptions?: { maxEdges?: number; numEdgeCandidates?: number };
}

/**
 * An auto-embedding field: mongot embeds the text at `path` itself (Voyage AI)
 * at index time and at query time, so no vector is stored or sent.
 */
export interface AutoEmbedField<Doc = Document> {
	type: 'autoEmbed';
	path: SearchPath<Doc>;
	/** The embedding model, such as `'voyage-4'`. */
	model: string;
	modality?: 'text';
	[option: string]: unknown;
}

/** A field a `$vectorSearch` `filter` may use. */
export interface VectorFilterField<Doc = Document> {
	type: 'filter';
	path: SearchPath<Doc>;
}

/** The definition of a `vectorSearch` index. */
export interface VectorSearchDefinition<Doc = Document> {
	fields: readonly (
		| VectorField<Doc>
		| AutoEmbedField<Doc>
		| VectorFilterField<Doc>
	)[];
}

/**
 * The definition of a `search` index: the mappings, analyzers, synonyms… as
 * mongot reads them. Passed as it is — the server owns its vocabulary.
 */
export interface FullTextDefinition {
	mappings?: { dynamic?: boolean | Document; fields?: Document };
	analyzer?: string;
	searchAnalyzer?: string;
	analyzers?: readonly Document[];
	synonyms?: readonly Document[];
	storedSource?: boolean | Document;
	[option: string]: unknown;
}

/**
 * A search index, as `defineCollection({ searchIndexes })` takes it. `type`
 * is `'search'` unless it says `'vectorSearch'`.
 */
export type SearchIndex<Doc = Document> =
	| {
			name: string;
			type?: 'search';
			definition: FullTextDefinition;
	  }
	| {
			name: string;
			type: 'vectorSearch';
			definition: VectorSearchDefinition<Doc>;
	  };

/** A search index as the definition keeps it: its type spelled out. */
export interface ResolvedSearchIndex {
	readonly name: string;
	readonly type: 'search' | 'vectorSearch';
	readonly definition: Document;
}

function isPlain(value: unknown): value is Document {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The search indexes of a config, checked and with their type spelled out.
 * A mistake here is the author's, found when the collection is defined —
 * long before a server is asked to build anything.
 */
export function resolveSearchIndexes(
	collection: string,
	indexes: readonly SearchIndex<never>[] | undefined,
): readonly ResolvedSearchIndex[] {
	const names = new Set<string>();
	const resolved = (indexes ?? []).map((index): ResolvedSearchIndex => {
		const name = (index as { name?: unknown }).name;
		if (typeof name !== 'string' || name === '') {
			throw new TypeError(
				`defineCollection: a search index of "${collection}" has no name. Search indexes are found by name, so each one needs its own.`,
			);
		}
		if (names.has(name)) {
			throw new TypeError(
				`defineCollection: "${collection}" declares the search index "${name}" twice.`,
			);
		}
		names.add(name);
		const type = index.type ?? 'search';
		if (type !== 'search' && type !== 'vectorSearch') {
			throw new TypeError(
				`defineCollection: the search index "${name}" of "${collection}" has the type ${JSON.stringify(type)}; it is 'search' or 'vectorSearch'.`,
			);
		}
		if (!isPlain(index.definition)) {
			throw new TypeError(
				`defineCollection: the search index "${name}" of "${collection}" needs a \`definition\` object.`,
			);
		}
		const fields = (index.definition as { fields?: unknown }).fields;
		if (
			type === 'vectorSearch' &&
			(!Array.isArray(fields) || fields.length === 0)
		) {
			throw new TypeError(
				`defineCollection: the vectorSearch index "${name}" of "${collection}" needs a non-empty \`definition.fields\` (a vector or autoEmbed field, and the fields a filter uses).`,
			);
		}
		return Object.freeze({
			name,
			type,
			definition: structuredClone(index.definition) as Document,
		});
	});
	return Object.freeze(resolved);
}
