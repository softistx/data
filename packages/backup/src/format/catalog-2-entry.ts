import { FINGERPRINT_MAX, isEntryName, isOptionalText } from './catalog';
import { byBytes, isCount, isRecord, onlyKeys, SHA256 } from './fields';
import { isBackupId } from './ids';

const ATTRIBUTES_MAX = 16 * 1024;
const MEMBERS_MAX = 65_536;

const OBJECT = /^(0|[1-9]\d{0,8})(\.tar)?\.age$/;
const ARRAY_INDEX = /^(0|[1-9]\d*)$/;

function attributesProblem(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (
		!isRecord(value) ||
		!Object.values(value).every((v) => typeof v === 'string')
	) {
		return 'its attributes are not strings';
	}
	// JSON.parse moves integer-like keys first: their place says nothing.
	const keys = Object.keys(value).filter((key) => !ARRAY_INDEX.test(key));
	if (keys.some((k, i) => i > 0 && byBytes(keys[i - 1] as string, k) >= 0)) {
		return 'its attribute keys are not sorted';
	}
	return Buffer.byteLength(JSON.stringify(value)) > ATTRIBUTES_MAX
		? 'its attributes are over 16 KiB'
		: undefined;
}

const ENTRY_KEYS = [
	'name',
	'object',
	'member',
	'in',
	'size',
	'sha256',
	'fingerprint',
	'attributes',
	'stale',
];

/** Why one line is not an entry of the format 2 catalog of `id`. */
export function entryProblem(value: unknown, id: string): string | undefined {
	if (!isRecord(value) || !onlyKeys(value, ENTRY_KEYS)) {
		return 'an entry is not a record of format 2 fields';
	}
	const name = value['name'];
	if (!isEntryName(name) || !name.isWellFormed()) {
		return 'an entry name is not one';
	}
	const object = value['object'];
	const found = typeof object === 'string' ? OBJECT.exec(object) : null;
	if (!found) return 'an entry object is not one';
	const member = value['member'];
	if (
		found[2] === undefined
			? member !== undefined
			: !isCount(member) || member >= MEMBERS_MAX
	) {
		return 'an entry member does not fit its object';
	}
	const holder = value['in'];
	if (holder !== undefined && (!isBackupId(holder) || holder >= id)) {
		return 'an entry is stored in no older backup';
	}
	if (!isCount(value['size'])) return 'an entry size is not a count of bytes';
	if (typeof value['sha256'] !== 'string' || !SHA256.test(value['sha256'])) {
		return 'an entry sha256 is not 64 hex digits';
	}
	if (!isOptionalText(value['fingerprint'], FINGERPRINT_MAX)) {
		return 'an entry fingerprint is not one';
	}
	if (value['stale'] !== undefined && value['stale'] !== true) {
		return 'an entry stale mark is not true';
	}
	return attributesProblem(value['attributes']);
}
