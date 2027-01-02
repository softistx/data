import type { Decrypter } from 'age-encryption';
import { type At, fetchCatalog } from '../backups/read';
import type { Run } from '../backups/run';
import type { Catalog, CatalogEntry } from '../format/catalog';
import type { Manifest } from '../format/manifest';
import { locate } from './view';

/** An entry of the backup built on, and where its object is. */
export interface Known {
	size: number;
	sha256: string;
	fingerprint: string | undefined;
	/** The backup holding its object, and the object's key there. */
	in: string;
	object: string;
	member?: number | undefined;
	attributes?: Readonly<Record<string, string>> | undefined;
}

/** The entries of the base by name, each with where its object is. */
export function knownOf(
	base: string,
	entries: readonly CatalogEntry[],
): Map<string, Known> {
	return new Map(
		entries.map((entry) => [
			entry.name,
			{
				size: entry.size,
				sha256: entry.sha256,
				fingerprint: entry.fingerprint,
				in: entry.in ?? base,
				object: entry.object,
				member: entry.member,
				attributes: entry.attributes,
			},
		]),
	);
}

/**
 * The base's catalog, refused when it was made from another source, and —
 * in format 2 — when it points at an object its holder does not list.
 */
export async function catalogOf(
	run: Run,
	options: { sourceKind: string; decrypter: Decrypter; path: string },
	at: At,
	manifest: Manifest,
	chain: ReadonlyMap<string, Manifest>,
): Promise<Catalog> {
	const catalog = await fetchCatalog(
		run.ctx,
		at,
		manifest,
		options.decrypter,
		options.path,
	);
	if (
		catalog.source.kind !== options.sourceKind ||
		catalog.source.id !== undefined
	) {
		throw new TypeError(
			`create on "${run.ctx.backup}": the source is not of the kind the ` +
				'backup it builds on was made from',
		);
	}
	if (manifest.format === 'nxgt-backup/2') {
		for (const entry of catalog.entries) locate(run.ctx, at, chain, entry);
	}
	return catalog;
}
