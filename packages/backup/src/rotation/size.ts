import type { Candidate, KeepPolicy } from './policy';
import type { Reach } from './reach';

/** The newest `last` backups, or the newest: never dropped for their size. */
function floorOf(past: readonly Candidate[], policy: KeepPolicy): Set<string> {
	const count = policy.last ?? 1;
	return new Set(
		[
			...past.slice(0, count),
			...past.filter((c) => !c.unusable).slice(0, count),
		].map((c) => c.id),
	);
}

export function sizeOf(
	newest: readonly Candidate[],
	{ reasons }: Reach,
): number {
	return newest
		.filter((c) => reasons.get(c.id)?.length)
		.reduce((sum, c) => sum + c.storedSize, 0);
}

/**
 * The oldest kept backup the size rule may drop: not the floor, not a held
 * one, not one newer than now. A format 1 one must not be built on by a kept
 * one; a format 2 one must free something by going, as one referenced does
 * not.
 */
export function droppable(
	newest: readonly Candidate[],
	current: Reach,
	policy: KeepPolicy,
	now: Date,
	without: (id: string) => Reach,
): Candidate | undefined {
	const past = newest.filter(
		(c) => !c.standIn && c.createdAt.getTime() <= now.getTime(),
	);
	const floor = floorOf(past, policy);
	const kept = newest.filter((c) => current.reasons.get(c.id)?.length);
	const total = sizeOf(newest, current);
	return [...kept]
		.reverse()
		.find(
			(c) =>
				!floor.has(c.id) &&
				!c.held &&
				c.createdAt.getTime() <= now.getTime() &&
				(c.holders === undefined
					? !kept.some((k) => k.parent === c.id)
					: sizeOf(newest, without(c.id)) < total),
		);
}
