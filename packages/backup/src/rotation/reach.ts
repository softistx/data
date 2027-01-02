import type { Candidate } from './policy';

/** What must stay, given what the rules keep. */
export interface Reach {
	/** Why each candidate is kept; empty for one that goes. */
	reasons: Map<string, string[]>;
	/** Every id a kept backup references, there or not: none is removed. */
	needed: Set<string>;
}

/** Format 1's parents, transitively: each kept backup builds on them. */
function addParents(
	newest: readonly Candidate[],
	byId: ReadonlyMap<string, Candidate>,
	reasons: Map<string, string[]>,
): void {
	const pending = newest.filter((c) => reasons.get(c.id)?.length);
	while (pending.length > 0) {
		const child = pending.pop() as Candidate;
		const parent = child.parent === null ? undefined : byId.get(child.parent);
		if (!parent) continue;
		const why = reasons.get(parent.id) as string[];
		const first = why.length === 0;
		why.push(`parent of ${child.id}`);
		if (first) pending.push(parent);
	}
}

/**
 * The holders of every backup kept so far, whole. Holders of holders are not
 * followed: nothing of theirs is referenced.
 */
function addHolders(
	newest: readonly Candidate[],
	reasons: Map<string, string[]>,
): Set<string> {
	const needed = new Set<string>();
	const members = newest.filter((c) => reasons.get(c.id)?.length);
	for (const member of members) {
		for (const holder of member.holders ?? []) {
			needed.add(holder);
			reasons.get(holder)?.push(`holder of ${member.id}`);
		}
	}
	return needed;
}

/**
 * Where what a backup needs cannot be told, every older format 2 one stays:
 * any of them may hold its bytes.
 */
function addBlind(
	newest: readonly Candidate[],
	blind: readonly string[],
	reasons: Map<string, string[]>,
): void {
	const latest = [...blind].sort().at(-1);
	if (latest === undefined) return;
	for (const c of newest) {
		if (c.holders === undefined || c.standIn || c.id >= latest) continue;
		reasons
			.get(c.id)
			?.push(`older than ${latest}, whose manifest does not say what it needs`);
	}
}

/** The reasons of the rules, with everything a kept backup needs kept too. */
export function reach(
	newest: readonly Candidate[],
	byRule: ReadonlyMap<string, readonly string[]>,
	dropped: ReadonlySet<string>,
	blind: readonly string[],
): Reach {
	const reasons = new Map<string, string[]>(
		newest.map((c) => [
			c.id,
			dropped.has(c.id) ? [] : [...(byRule.get(c.id) ?? [])],
		]),
	);
	addBlind(newest, blind, reasons);
	addParents(newest, new Map(newest.map((c) => [c.id, c])), reasons);
	const needed = addHolders(newest, reasons);
	return { reasons, needed };
}
