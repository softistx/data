import { CALENDAR, periodOf } from './periods';
import { reach } from './reach';
import { droppable, sizeOf } from './size';

/**
 * Which backups to keep. Rules add up: a backup any rule keeps is kept.
 * Calendar rules count in UTC, newest first, and keep the newest backup of
 * each period — `daily: 7` keeps the last backup of each of the 7 most
 * recent days that have one.
 */
export interface KeepPolicy {
	/** The newest `last` backups. */
	last?: number | undefined;
	hourly?: number | undefined;
	daily?: number | undefined;
	/** ISO weeks, Monday first. */
	weekly?: number | undefined;
	monthly?: number | undefined;
	yearly?: number | undefined;
	/** Every backup younger than this, in milliseconds. */
	within?: number | undefined;
	/**
	 * At most this many stored bytes in all: the oldest kept backups go
	 * until the rest fit — never the newest `last` (the newest, without
	 * `last`, which this rule then keeps), a held one, or one a kept backup
	 * builds on.
	 */
	maxTotalSize?: number | undefined;
}

/** A backup as the plan sees it. */
export interface Candidate {
	id: string;
	createdAt: Date;
	storedSize: number;
	/** The backup it builds on, if any: kept for as long as it is. */
	parent: string | null;
	held: boolean;
	/**
	 * It stands in for a backup that does not read: kept, with its parent,
	 * but no rule counts it, so it takes no backup's place.
	 */
	standIn?: boolean | undefined;
	/**
	 * Format 2: the backups whose objects it references, kept whole while it
	 * is. Absent for format 1.
	 */
	holders?: readonly string[] | undefined;
	/** Format 2: a holder is missing or differs. */
	unusable?: boolean | undefined;
}

/** One backup's fate, and why. */
export interface Decision {
	id: string;
	createdAt: Date;
	storedSize: number;
	reasons: string[];
}

export interface Plan {
	kept: Decision[];
	removed: Decision[];
	/** `maxTotalSize` is set, and what is kept is still over it. */
	overSize: boolean;
	/** Ids a kept backup references, there or not. */
	needed: Set<string>;
}

const RULES = ['last', ...CALENDAR, 'within', 'maxTotalSize'] as const;

/** The policy, checked: at least one rule, each a whole number above 0. */
export function checkPolicy(policy: KeepPolicy, where: string): KeepPolicy {
	if (typeof policy !== 'object' || policy === null) {
		throw new TypeError(`${where}: keep must name at least one rule`);
	}
	let any = false;
	for (const rule of RULES) {
		const value = policy[rule];
		if (value === undefined) continue;
		if (!Number.isSafeInteger(value) || value < 1) {
			throw new TypeError(
				`${where}: keep.${rule} must be a whole number, 1 or more`,
			);
		}
		any = true;
	}
	if (!any) throw new TypeError(`${where}: keep must name at least one rule`);
	return policy;
}

/**
 * Why each backup is kept, by the rules alone. A backup newer than `now` is
 * kept for that alone, and takes no place in `last`, the calendar or the
 * floor: a creator whose clock runs fast must not push a real backup out.
 */
function byRules(
	newest: readonly Candidate[],
	policy: KeepPolicy,
	now: Date,
): Map<string, string[]> {
	const reasons = new Map<string, string[]>(newest.map((c) => [c.id, []]));
	const add = (id: string, why: string) => reasons.get(id)?.push(why);
	const past = newest.filter(
		(c) => !c.standIn && c.createdAt.getTime() <= now.getTime(),
	);
	past.slice(0, policy.last ?? 0).forEach((c, i) => {
		add(c.id, `last ${i + 1} of ${policy.last}`);
	});
	if (policy.maxTotalSize !== undefined && policy.last === undefined) {
		const newestPast = past[0];
		if (newestPast) add(newestPast.id, 'the newest, under maxTotalSize');
	}
	for (const rule of CALENDAR) {
		let left = policy[rule] ?? 0;
		let previous: string | undefined;
		for (const c of past) {
			if (left === 0) break;
			const period = periodOf(rule, c.createdAt);
			if (period === previous) continue;
			previous = period;
			left--;
			add(c.id, `${rule} ${period}`);
		}
	}
	for (const c of newest) {
		const age = now.getTime() - c.createdAt.getTime();
		if (policy.within !== undefined && age >= 0 && age <= policy.within) {
			add(c.id, 'within');
		}
		if (age < 0) add(c.id, 'newer than now');
		if (c.held) add(c.id, 'held');
	}
	return reasons;
}

/**
 * The rules over every backup, and again over the usable ones alone: a broken
 * backup then takes no good one's place, and an accidental loss removes
 * nothing more than before it.
 */
function byRulesTwice(
	newest: readonly Candidate[],
	policy: KeepPolicy,
	now: Date,
): Map<string, string[]> {
	const reasons = byRules(newest, policy, now);
	if (!newest.some((c) => c.unusable)) return reasons;
	const usable = newest.filter((c) => !c.unusable);
	for (const [id, why] of byRules(usable, policy, now)) {
		const known = reasons.get(id) as string[];
		known.push(...why.filter((reason) => !known.includes(reason)));
	}
	return reasons;
}

/** Which backups the policy keeps, which it removes, and why. */
export function plan(
	candidates: readonly Candidate[],
	policy: KeepPolicy,
	now: Date,
	blind: readonly string[] = [],
): Plan {
	const newest = [...candidates].sort(
		(a, b) =>
			b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1),
	);
	const byRule = byRulesTwice(newest, policy, now);
	const dropped = new Set<string>();
	const without = (id?: string) =>
		reach(
			newest,
			byRule,
			id === undefined ? dropped : new Set([...dropped, id]),
			blind,
		);
	let current = without();
	let overSize = false;
	const max = policy.maxTotalSize;
	// Recomputed after each drop: a parent kept only for a child that went
	// stops being kept, and may go in turn.
	while (max !== undefined && sizeOf(newest, current) > max) {
		const next = droppable(newest, current, policy, now, without);
		if (!next) {
			overSize = true;
			break;
		}
		dropped.add(next.id);
		current = without();
	}
	const decision = (c: Candidate, why: string[]): Decision => ({
		id: c.id,
		createdAt: c.createdAt,
		storedSize: c.storedSize,
		reasons: why,
	});
	const kept: Decision[] = [];
	const removed: Decision[] = [];
	for (const c of newest) {
		const why = current.reasons.get(c.id) as string[];
		if (why.length > 0) kept.push(decision(c, why));
		else if (dropped.has(c.id) || (byRule.get(c.id)?.length ?? 0) > 0)
			removed.push(decision(c, ['over maxTotalSize']));
		else removed.push(decision(c, ['no rule keeps it']));
	}
	return { kept, removed, overSize, needed: current.needed };
}
