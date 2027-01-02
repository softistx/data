import {
	type Catalog,
	type CatalogEntry,
	isOptionalText,
	POSITION_MAX,
} from './catalog';
import { entryProblem } from './catalog-2-entry';
import { byBytes, isCount, isRecord, onlyKeys } from './fields';
import type { Manifest2 } from './manifest-2';

export const CATALOG_2_FORMAT = 'nxgt-backup-catalog/2';

/** The longest line, in bytes, its newline apart. */
export const LINE_MAX = 512 * 1024;
const SOURCE_ID_MAX = 1024;

/** What the footer records about the whole catalog. */
export interface Footer {
	entries: number;
	size: number;
	stale: number;
	omitted: { vanished: number; unreadable: number };
	position?: string | undefined;
}

/** The catalog's lines: the header, one per entry, then the footer. */
export function catalogLines(
	header: { backup: string; id: string; source: Catalog['source'] },
	entries: readonly CatalogEntry[],
	footer: Pick<Footer, 'omitted' | 'position'>,
): string[] {
	const line = (value: unknown) => {
		const text = JSON.stringify(value);
		if (Buffer.byteLength(text) > LINE_MAX) {
			throw new TypeError(
				`create on "${header.backup}": a catalog line would be over 512 KiB`,
			);
		}
		return `${text}\n`;
	};
	return [
		line({ format: CATALOG_2_FORMAT, ...header }),
		...entries.map(line),
		line({
			end: true,
			entries: entries.length,
			size: entries.reduce((sum, entry) => sum + entry.size, 0),
			stale: entries.filter((entry) => entry.stale).length,
			...footer,
		}),
	];
}

function headerProblem(
	value: unknown,
	manifest: Manifest2,
): string | undefined {
	if (
		!isRecord(value) ||
		value['format'] !== CATALOG_2_FORMAT ||
		!onlyKeys(value, ['format', 'backup', 'id', 'source'])
	) {
		return 'it is not a format 2 catalog';
	}
	if (value['backup'] !== manifest.backup || value['id'] !== manifest.id) {
		return 'it is another backup’s';
	}
	const source = value['source'];
	if (
		!isRecord(source) ||
		!onlyKeys(source, ['kind', 'id']) ||
		typeof source['kind'] !== 'string' ||
		!isOptionalText(source['id'], SOURCE_ID_MAX)
	) {
		return 'its source is not one';
	}
	return undefined;
}

const FOOTER_KEYS = ['end', 'entries', 'size', 'stale', 'omitted', 'position'];

function footerProblem(
	value: unknown,
	entries: readonly CatalogEntry[],
): string | undefined {
	if (
		!isRecord(value) ||
		value['end'] !== true ||
		!onlyKeys(value, FOOTER_KEYS)
	) {
		return 'it has no footer';
	}
	if (
		value['entries'] !== entries.length ||
		value['size'] !== entries.reduce((sum, e) => sum + e.size, 0) ||
		value['stale'] !== entries.filter((e) => e.stale).length
	) {
		return 'its footer totals do not match its entries';
	}
	const omitted = value['omitted'];
	if (
		!isRecord(omitted) ||
		!onlyKeys(omitted, ['vanished', 'unreadable']) ||
		!isCount(omitted['vanished']) ||
		!isCount(omitted['unreadable'])
	) {
		return 'its omitted counts are not counts';
	}
	return isOptionalText(value['position'], POSITION_MAX)
		? undefined
		: 'its position is not one';
}

/**
 * What the entries must satisfy together: names strictly ascending by bytes,
 * own objects listed by the manifest, every holder named and used, and per
 * backup storing them, pack members and whole objects in ascending order.
 */
function crossProblem(
	entries: readonly CatalogEntry[],
	manifest: Manifest2,
): string | undefined {
	const own = new Set(manifest.objects.map((object) => object.key));
	const holders = new Set(manifest.holders.map((holder) => holder.id));
	const used = new Set<string>();
	const last = new Map<string, [number, number]>();
	let previous: string | undefined;
	for (const entry of entries) {
		if (previous !== undefined && byBytes(previous, entry.name) >= 0) {
			return 'its names do not ascend';
		}
		previous = entry.name;
		const holder = entry.in;
		if (holder === undefined) {
			if (!own.has(entry.object))
				return 'it names an object the manifest lacks';
		} else if (!holders.has(holder)) {
			return 'it names a backup that is not a holder';
		} else used.add(holder);
		const packed = entry.member !== undefined;
		const at: [number, number] = [
			Number.parseInt(entry.object, 10),
			entry.member ?? 0,
		];
		const slot = `${holder ?? ''} ${packed}`;
		const before = last.get(slot);
		if (before && (at[0] - before[0] || at[1] - before[1]) <= 0) {
			return 'its entries do not follow the objects';
		}
		last.set(slot, at);
	}
	return used.size === holders.size
		? undefined
		: 'a holder of the manifest is not used';
}

/**
 * The catalog a format 2 `catalog.age` decrypted to, checked against its
 * manifest, or why it is not one.
 */
export function readCatalog2(
	text: string,
	manifest: Manifest2,
): Catalog | string {
	if (!text.endsWith('\n')) return 'it does not end with a newline';
	const lines = text.slice(0, -1).split('\n');
	if (lines.length < 2) return 'it has no footer';
	const values: unknown[] = [];
	for (const line of lines) {
		if (Buffer.byteLength(line) > LINE_MAX) return 'a line is over 512 KiB';
		try {
			values.push(JSON.parse(line));
		} catch {
			return 'a line is not JSON';
		}
	}
	const [header, ...rest] = values;
	const footer = rest.pop();
	const head = headerProblem(header, manifest);
	if (head) return head;
	for (const value of rest) {
		const problem = entryProblem(value, manifest.id);
		if (problem) return problem;
	}
	const entries = rest as CatalogEntry[];
	const problem =
		footerProblem(footer, entries) ?? crossProblem(entries, manifest);
	if (problem) return problem;
	const { position } = footer as Footer;
	return {
		format: CATALOG_2_FORMAT,
		source: (header as Catalog).source,
		entries,
		...(position === undefined ? {} : { position }),
	};
}
