import type { CollectionContext } from './context';
import { type Fields, isRecord } from './filters';
import { touchedBy } from './touched-by';

/**
 * What a write may say about the stamps: the policy `toDocument` and
 * `toUpdate` apply before anything is sent. A create may give the
 * timestamps, an update `updatedAt` and the version it expects; the rest is
 * the collection's to write.
 */

/**
 * The stamps only the collection writes, by their names here: the
 * soft-delete field, the version and the actors.
 */
export function keptByCollection(ctx: CollectionContext): string[] {
	const { deletedAt, version, createdBy, updatedBy, deletedBy } = ctx.stamps;
	return [deletedAt, version, createdBy, updatedBy, deletedBy].filter(
		(name): name is string => name !== false,
	);
}

function refused(ctx: CollectionContext, method: string, name: string) {
	return new TypeError(
		`${method}: "${name}" is kept by "${ctx.name}" itself and cannot be ` +
			'written. `raw` is the way to set it by hand.',
	);
}

/** Refuses a new document that gives a stamp the collection keeps. */
export function refuseKeptOnCreate(
	ctx: CollectionContext,
	document: Fields,
): void {
	for (const name of keptByCollection(ctx)) {
		if (document[name] !== undefined) throw refused(ctx, 'create', name);
	}
}

/**
 * The stamps a document without parsing still needs: they are the
 * collection's to write, so `validate: 'off'` leaves no caller able to.
 */
export function fillStamps(ctx: CollectionContext, document: Fields): void {
	for (const name of Object.values(ctx.stamps)) {
		const field = name === false ? undefined : ctx.shape[name];
		if (name !== false && field && document[name] === undefined) {
			document[name] = field.parse(undefined);
		}
	}
}

/**
 * The version a patch expects, taken out of it: under the version field's
 * name it is a condition, not a value to write.
 */
export function expectedVersionOf(
	ctx: CollectionContext,
	method: string,
	patch: Fields,
): number | undefined {
	const field = ctx.stamps.version;
	if (!field || patch[field] === undefined) return undefined;
	const expected = patch[field];
	delete patch[field];
	if (method !== 'update') throw refused(ctx, method, field);
	if (!ctx.locks) {
		throw new TypeError(
			`update: "${field}" is an expected version, and "${ctx.name}" is ` +
				'used here without its optimistic lock',
		);
	}
	if (
		typeof expected !== 'number' ||
		!Number.isInteger(expected) ||
		expected < 0
	) {
		throw new TypeError(
			`update: the expected "${field}" must be a whole number, not ${String(expected)}`,
		);
	}
	return expected;
}

/**
 * Refuses a patch that names `_id`, as a field or through any operator —
 * `$set`, `$unset`, `$rename` onto it or away from it, a path under it — and
 * even as `undefined`, which `withoutUndefined` would otherwise drop.
 *
 * MongoDB never changes an `_id`: a new one comes back from the server as
 * `ImmutableField` (66) — measured on mongod 8.2, the upsert's message quotes
 * the new value — and the same one is sent for nothing. An upsert's values
 * are written on both halves, so the id an insert gets is said in its filter
 * instead. Only this package's own calls go through here; the driver's
 * `updateOne` and the rest, and `raw`, still send what they are given. The
 * message names the call and the collection, never the value, which came off
 * a request body more often than not.
 */
export function refuseId(
	ctx: CollectionContext,
	method: 'update' | 'updateMany' | 'upsert',
	patch: unknown,
): void {
	if (!isRecord(patch) || !touchedBy(patch).written.has('_id')) return;
	const tail =
		method === 'upsert'
			? 'Name it in the filter, which is what an inserted document is seeded from'
			: 'Leave it out; a document that needs another _id is a new document';
	throw new TypeError(
		`${method} on "${ctx.name}": "_id" is immutable, and ${
			method === 'upsert' ? 'an upsert' : 'an update'
		} never writes it. ${tail}`,
	);
}

/**
 * Refuses a patch that writes a stamp the collection keeps, or takes the
 * updated stamp away, and answers the fields it writes.
 */
export function refuseFixed(
	ctx: CollectionContext,
	method: string,
	patch: Fields,
): Set<string> {
	const { written, removed } = touchedBy(patch);
	const fixed = [...keptByCollection(ctx), ctx.stamps.createdAt];
	for (const name of fixed) {
		if (name && written.has(name)) throw refused(ctx, method, name);
	}
	const { updatedAt } = ctx.stamps;
	if (updatedAt && removed.has(updatedAt)) {
		throw new TypeError(
			`${method}: "${updatedAt}" is kept by "${ctx.name}" itself and cannot ` +
				'be removed, renamed away or renamed onto. `raw` is the way to do it by hand.',
		);
	}
	return written;
}
