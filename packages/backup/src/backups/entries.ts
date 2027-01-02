import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Base } from '../chain/base';
import type { Known } from '../chain/known';
import { sealToFile } from '../crypto/seal';
import {
	type CatalogEntry,
	FINGERPRINT_MAX,
	isEntryName,
	isOptionalText,
	POSITION_MAX,
} from '../format/catalog';
import { byBytes } from '../format/fields';
import type { StoredObject } from '../format/manifest';
import { OBJECTS_MAX } from '../format/manifest-2';
import type { BackupSource, SourceEntry } from '../source/types';
import { putAll, type Run } from './run';

/** Seals one stream into the staging folder, stores it, and removes it. */
export async function store(
	run: Run,
	key: string,
	stream: ReadableStream<Uint8Array>,
): Promise<StoredObject> {
	const file = join(run.folder, key);
	try {
		const sealed = await sealToFile(stream, run.ctx.recipients, file);
		await putAll(run, key, file);
		return { key, ...sealed.stored };
	} finally {
		await rm(file, { force: true });
	}
}

/** Whether every repository has failed: nothing more is worth reading. */
export function nowhereLeft(run: Run): boolean {
	return run.failed.size === run.ctx.repositories.length;
}

/** What `storeEntries` gathered: the catalog's entries and the objects. */
export interface Stored {
	entries: CatalogEntry[];
	objects: StoredObject[];
	/** How many entries point to an object of the backup built on. */
	reused: number;
	position: string | undefined;
}

function checkEntry(run: Run, entry: SourceEntry, names: Set<string>): void {
	if (!isEntryName(entry.name) || names.has(entry.name)) {
		throw new TypeError(
			`create on "${run.ctx.backup}": the source gave an entry name that is ` +
				'empty, over 4096 characters, holds a NUL, or was given twice',
		);
	}
	if (!isOptionalText(entry.fingerprint, FINGERPRINT_MAX)) {
		throw new TypeError(
			`create on "${run.ctx.backup}": the source gave a fingerprint that is ` +
				'not a string of at most 1024 bytes',
		);
	}
	names.add(entry.name);
}

/** Format 2's catalog is ordered: the source must give names that ascend. */
function checkOrder(
	run: Run,
	name: string,
	previous: string | undefined,
): void {
	if (run.ctx.format !== 2) return;
	if (
		!name.isWellFormed() ||
		(previous !== undefined && byBytes(previous, name) >= 0)
	) {
		throw new TypeError(
			`create on "${run.ctx.backup}": format 2 needs entry names that are ` +
				'well-formed Unicode and given in ascending order of their UTF-8 bytes',
		);
	}
}

/** Where to seal an entry, and what may stand in for it. */
interface Slot {
	key: string;
	base: Base | undefined;
	/** How many objects this backup stores already. */
	stored: number;
}

/**
 * Seals one entry and stores it — unless the backup built on recorded the
 * same bytes under its name, in a backup that stays referenced: the sealed
 * file is then dropped, and the entry points to the object already stored.
 */
async function storeOne(
	run: Run,
	entry: SourceEntry,
	{ key, base, stored }: Slot,
): Promise<{ entry: CatalogEntry; object?: StoredObject }> {
	const file = join(run.folder, key);
	const known = base?.known.get(entry.name);
	const evicted = known !== undefined && base?.evicted.has(known.in) === true;
	try {
		let sealed: Awaited<ReturnType<typeof sealToFile>>;
		try {
			sealed = await seal(run, entry, file);
		} catch (error) {
			run.gate.check();
			// Read only to leave its holder: unchanged by its fingerprint, so
			// the copy already stored is still right.
			if (evicted && unchanged(entry, known)) {
				return { entry: pointer(entry, known) };
			}
			throw error;
		}
		const fingerprint =
			entry.fingerprint === undefined ? {} : { fingerprint: entry.fingerprint };
		// The same digest is the same bytes: the size is in what it hashed.
		if (known && !evicted && known.sha256 === sealed.plain.sha256) {
			return { entry: pointer(entry, known) };
		}
		if (run.ctx.format === 2 && stored === OBJECTS_MAX) {
			throw new TypeError(
				`create on "${run.ctx.backup}": format 2 holds 400000 objects at ` +
					'most in one backup; split the source into several backups',
			);
		}
		await putAll(run, key, file);
		return {
			entry: { name: entry.name, object: key, ...sealed.plain, ...fingerprint },
			object: { key, ...sealed.stored },
		};
	} finally {
		await rm(file, { force: true });
	}
}

async function seal(run: Run, entry: SourceEntry, file: string) {
	const opened = await run.gate.race(
		() => entry.open(),
		(late) => late.cancel(run.gate.signal?.reason),
	);
	return sealToFile(
		run.progress.reading(run.gate.stream(opened)),
		run.ctx.recipients,
		file,
	);
}

/** Whether the source says the entry is as the base recorded it. */
function unchanged(entry: SourceEntry, known: Known): boolean {
	return (
		entry.fingerprint !== undefined && entry.fingerprint === known.fingerprint
	);
}

/** An entry pointing to the object the backup built on already has. */
function pointer(entry: SourceEntry, known: Known): CatalogEntry {
	return {
		name: entry.name,
		object: known.object,
		...(known.member === undefined ? {} : { member: known.member }),
		in: known.in,
		size: known.size,
		sha256: known.sha256,
		...(entry.fingerprint === undefined
			? {}
			: { fingerprint: entry.fingerprint }),
		...(known.attributes === undefined ? {} : { attributes: known.attributes }),
	};
}

/**
 * Reads the source's entries in turn and stores them. Given a `base`, an
 * entry whose fingerprint is the recorded one is not opened, and one whose
 * bytes are the recorded ones is not stored: both point to the object the
 * base already has, unless its backup is being left. Then asks the source
 * where it stands.
 */
export async function storeEntries(
	run: Run,
	source: BackupSource,
	base: Base | undefined,
): Promise<Stored> {
	const entries: CatalogEntry[] = [];
	const objects: StoredObject[] = [];
	const names = new Set<string>();
	let reused = 0;
	let previous: string | undefined;
	const { gate } = run;
	const given = gate.iterate(source.entries(base?.since, gate.options));
	for await (const entry of given) {
		checkEntry(run, entry, names);
		checkOrder(run, entry.name, previous);
		previous = entry.name;
		const known = base?.known.get(entry.name);
		if (known && !base?.evicted.has(known.in) && unchanged(entry, known)) {
			entries.push(pointer(entry, known));
			reused++;
			continue;
		}
		const key = `${objects.length}.age`;
		const one = await storeOne(run, entry, {
			key,
			base,
			stored: objects.length,
		});
		entries.push(one.entry);
		if (one.object) objects.push(one.object);
		else reused++;
		if (nowhereLeft(run)) break;
	}
	const position = await gate.race(() => source.position?.(gate.options));
	if (!isOptionalText(position, POSITION_MAX)) {
		throw new TypeError(
			`create on "${run.ctx.backup}": the source gave a position that is ` +
				'not a string of at most 64 KiB',
		);
	}
	return { entries, objects, reused, position };
}
