import type { Document } from 'mongodb';
import type { ResolvedSearchIndex } from '../definition/search-indexes';

/** A search index as `$listSearchIndexes` reports it. */
export interface LiveSearchIndex {
	name: string;
	/** Absent on an older mongot, which only had `search`. */
	type?: string;
	status?: string;
	queryable?: boolean;
	/** The definition being built, which may be ahead of `definition`. */
	latestDefinition?: Document;
	definition?: Document;
}

export interface SearchIndexDiff {
	/** Not on the server yet. */
	create: ResolvedSearchIndex[];
	/** There with another definition: changed in place, never rebuilt by hand. */
	update: ResolvedSearchIndex[];
	/** There with another type, which no update can change: dropped and created. */
	recreate: ResolvedSearchIndex[];
	unchanged: string[];
	/** On the server and in no definition. */
	extra: string[];
}

/**
 * Does `live` say everything `wanted` asks for? Only what the definition
 * writes is compared: mongot adds defaults of its own to a definition it
 * stores (an analyzer, `dynamic: false`), and comparing those for equality
 * would report a difference on every sync. An array must match element for
 * element, in order — a vector index's fields are positional.
 */
export function definitionCovers(wanted: unknown, live: unknown): boolean {
	if (Array.isArray(wanted)) {
		return (
			Array.isArray(live) &&
			live.length === wanted.length &&
			wanted.every((item, at) => definitionCovers(item, live[at]))
		);
	}
	if (typeof wanted === 'object' && wanted !== null) {
		if (typeof live !== 'object' || live === null || Array.isArray(live)) {
			return false;
		}
		return Object.entries(wanted).every(
			([key, value]) =>
				value === undefined || definitionCovers(value, (live as Document)[key]),
		);
	}
	return wanted === live;
}

/** What a search-index sync has to do, matched by name. */
export function diffSearchIndexes(
	wanted: readonly ResolvedSearchIndex[],
	live: readonly LiveSearchIndex[],
): SearchIndexDiff {
	const byName = new Map(live.map((index) => [index.name, index]));
	const diff: SearchIndexDiff = {
		create: [],
		update: [],
		recreate: [],
		unchanged: [],
		extra: [],
	};
	const named = new Set<string>();
	for (const index of wanted) {
		named.add(index.name);
		const existing = byName.get(index.name);
		if (!existing) diff.create.push(index);
		else if ((existing.type ?? 'search') !== index.type) {
			diff.recreate.push(index);
		} else if (
			definitionCovers(
				index.definition,
				existing.latestDefinition ?? existing.definition ?? {},
			)
		) {
			diff.unchanged.push(index.name);
		} else diff.update.push(index);
	}
	for (const name of byName.keys()) {
		if (!named.has(name)) diff.extra.push(name);
	}
	return diff;
}
