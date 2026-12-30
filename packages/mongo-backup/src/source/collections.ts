import { BSON, type Db, type Document } from 'mongodb';
import { raced } from '../abort';
import { MongoBackupError } from '../errors';
import { EXACT } from '../format/change';

/** Which collections a backup reads: their names, or a test on each name. */
export type CollectionFilter = readonly string[] | ((name: string) => boolean);

/** A collection or a view, as `listCollections` described it. */
export interface Listed {
	name: string;
	type: 'collection' | 'view';
	options: Document;
	/** Its UUID, as Extended JSON: a collection dropped and made again has another. */
	uuid: string;
}

/** Whether `name` is one the filter takes; `system.*` never is. */
export function takes(
	filter: CollectionFilter | undefined,
	name: string,
): boolean {
	if (name.startsWith('system.')) return false;
	if (filter === undefined) return true;
	return typeof filter === 'function' ? filter(name) : filter.includes(name);
}

/** The refusal of a collection of a type this version does not back up. */
const UNSUPPORTED_TYPE = () =>
	new MongoBackupError(
		'mongoSource: a collection is of a type this version does not back up ' +
			'(a time-series one); leave it out with collections',
		'UNSUPPORTED',
	);

/**
 * Refuses a time-series collection the filter takes. A name the filter lists
 * that is gone is no refusal here: the change stream replays its drop.
 */
export async function refuseTimeSeries(
	db: Db,
	filter: CollectionFilter | undefined,
	signal?: AbortSignal,
): Promise<void> {
	const all = await raced(signal, () => db.listCollections().toArray());
	for (const info of all) {
		if (takes(filter, info.name) && info.type === 'timeseries') {
			throw UNSUPPORTED_TYPE();
		}
	}
}

/**
 * The collections and views the filter takes, sorted by name. A name the
 * filter lists that the database lacks is a `TypeError`: a typo would
 * otherwise back up nothing, and say nothing.
 */
export async function listed(
	db: Db,
	filter: CollectionFilter | undefined,
	signal?: AbortSignal,
): Promise<Listed[]> {
	const all = await raced(signal, () =>
		db.listCollections({}, { nameOnly: false, ...EXACT }).toArray(),
	);
	const found: Listed[] = [];
	for (const info of all) {
		if (!takes(filter, info.name)) continue;
		if (info.type !== 'collection' && info.type !== 'view') {
			throw new MongoBackupError(
				'mongoSource: a collection is of a type this version does not back up ' +
					'(a time-series one); leave it out with collections',
				'UNSUPPORTED',
			);
		}
		found.push({
			name: info.name,
			type: info.type,
			options: (info as { options?: Document }).options ?? {},
			uuid: BSON.EJSON.stringify(
				(info as { info?: { uuid?: unknown } }).info?.uuid ?? null,
			),
		});
	}
	if (Array.isArray(filter)) {
		const names = new Set(found.map((c) => c.name));
		if (!filter.every((name) => names.has(name))) {
			throw new TypeError(
				'mongoSource: a collection named in collections is not in the database',
			);
		}
	}
	return found.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
