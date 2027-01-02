import type { Known } from './known';

/**
 * The backups to stop referencing, so that a new backup has at most `max`
 * holders: those with the fewest bytes still live in the backup built on.
 * Their entries are read from the source and stored again.
 */
export function evictedHolders(
	known: ReadonlyMap<string, Known>,
	max: number,
): Set<string> {
	const live = new Map<string, number>();
	for (const entry of known.values()) {
		live.set(entry.in, (live.get(entry.in) ?? 0) + entry.size);
	}
	const fewest = [...live].sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1));
	return new Set(
		fewest.slice(0, Math.max(0, fewest.length - max)).map(([id]) => id),
	);
}
