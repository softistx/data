import { isBackupName } from '../definition/define-backup';
import { isCount, isRecord, SHA256 } from './fields';
import { isBackupId, timeOfId } from './ids';
import type { BackupKind, StoredObject } from './manifest';

export const MANIFEST_2_FORMAT = 'nxgt-backup/2';

/** The most backups a manifest can reference. */
export const HOLDERS_MAX = 1000;
/** The most objects a backup can store itself. */
export const OBJECTS_MAX = 400_000;
export const RECIPIENTS_MAX = 256;

/**
 * A backup holding bytes this one references: its id, and the SHA-256 of its
 * `manifest.json`, which pins what it holds.
 */
export interface Holder {
	id: string;
	sha256: string;
}

/**
 * A format 2 manifest. `holders` is exactly the set of older backups whose
 * objects the catalog references; `parent` is information only, and may be
 * gone.
 */
export interface Manifest2 {
	format: typeof MANIFEST_2_FORMAT;
	backup: string;
	id: string;
	createdAt: string;
	kind: BackupKind;
	parent: string | null;
	holders: Holder[];
	recipients: string[];
	compression: 'zstd';
	catalog: StoredObject;
	/** Its own objects only, numbered in ascending order, gaps allowed. */
	objects: StoredObject[];
}

const KEYS =
	'format,backup,id,createdAt,kind,parent,holders,recipients,compression,catalog,objects';
const OBJECT_KEY = /^(0|[1-9]\d{0,8})(?:\.tar)?\.age$/;
const RECIPIENT = /^age1[\x21-\x7e]+$/;

function hasKeys(value: unknown, keys: string): value is object {
	return isRecord(value) && Object.keys(value).join() === keys;
}

function objectProblem(value: unknown): string | undefined {
	if (!hasKeys(value, 'key,size,sha256')) {
		return 'an object is not a key, a size and a sha256';
	}
	const { key, size, sha256 } = value as StoredObject;
	if (typeof key !== 'string') return 'an object key is not one';
	if (!isCount(size)) return 'an object size is not a whole number of bytes';
	if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
		return 'an object sha256 is not 64 hex digits';
	}
	return undefined;
}

function headProblem(value: Record<string, unknown>): string | undefined {
	if (Object.keys(value).join() !== KEYS) {
		return 'its fields are not those of format 2, in order';
	}
	const { backup, id, createdAt, kind, parent, compression } = value;
	if (!isBackupName(backup)) return 'its backup name is not one';
	if (!isBackupId(id)) return 'its id is not a backup id';
	if (createdAt !== timeOfId(id).toISOString()) {
		return 'its createdAt is not the time in its id';
	}
	if (kind !== 'full' && kind !== 'incremental' && kind !== 'differential') {
		return 'its kind is not one this version reads';
	}
	if (kind === 'full' ? parent !== null : !isBackupId(parent) || parent >= id) {
		return 'its parent does not fit its kind';
	}
	if (compression !== 'zstd') return 'its compression is not zstd';
	const recipients = value['recipients'];
	if (
		!Array.isArray(recipients) ||
		recipients.length === 0 ||
		recipients.length > RECIPIENTS_MAX ||
		!recipients.every((r) => typeof r === 'string' && RECIPIENT.test(r))
	) {
		return 'its recipients are not age public keys';
	}
	return undefined;
}

function holdersProblem(value: Record<string, unknown>): string | undefined {
	const holders = value['holders'];
	if (!Array.isArray(holders)) return 'its holders are not a list';
	if (holders.length > HOLDERS_MAX) return 'it has over 1000 holders';
	if (value['kind'] === 'full' && holders.length > 0) {
		return 'a full backup has holders';
	}
	let previous = '';
	for (const holder of holders) {
		if (!hasKeys(holder, 'id,sha256'))
			return 'a holder is not an id and sha256';
		const { id, sha256 } = holder as Holder;
		if (!isBackupId(id) || id >= (value['id'] as string)) {
			return 'a holder is not an older backup';
		}
		if (id <= previous) return 'its holders are not in ascending order';
		if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
			return 'a holder sha256 is not 64 hex digits';
		}
		previous = id;
	}
	return undefined;
}

function objectsProblem(value: Record<string, unknown>): string | undefined {
	const catalog = objectProblem(value['catalog']);
	if (catalog) return catalog;
	if ((value['catalog'] as StoredObject).key !== 'catalog.age') {
		return 'its catalog key is not catalog.age';
	}
	const objects = value['objects'];
	if (!Array.isArray(objects)) return 'its objects are not a list';
	if (objects.length > OBJECTS_MAX) return 'it has over 400000 objects';
	let previous = -1;
	for (const object of objects) {
		const problem = objectProblem(object);
		if (problem) return problem;
		const found = OBJECT_KEY.exec((object as StoredObject).key);
		if (!found) return 'an object key is not one this format writes';
		const number = Number(found[1]);
		if (number <= previous) return 'its object numbers do not ascend';
		previous = number;
	}
	return undefined;
}

/** The bytes a format 2 manifest is written as: what its signature is over. */
export function serializeManifest2(manifest: Manifest2): string {
	return `${JSON.stringify(manifest)}\n`;
}

/**
 * `value`, parsed from `text`, as a format 2 manifest, or why it is not one.
 * `text` must be exactly what the format writes — no indentation, no repeated
 * key, one final newline — so that two readers cannot see two manifests in the
 * same signed bytes. Any unknown field is refused: an addition is format 3.
 */
export function readManifest2(
	value: Record<string, unknown>,
	text: string,
): Manifest2 | string {
	if (`${JSON.stringify(value)}\n` !== text) {
		return 'its bytes are not those format 2 writes';
	}
	const problem =
		headProblem(value) ?? holdersProblem(value) ?? objectsProblem(value);
	return problem ?? (value as unknown as Manifest2);
}
