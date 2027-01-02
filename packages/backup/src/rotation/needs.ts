import type { Gate } from '../abort/gate';
import { type BackupContext, keyOf } from '../backups/context';
import { MANIFEST } from '../backups/read';
import type { BackupError } from '../errors/backup-error';
import { upTo } from '../files/streams';
import { isRecord } from '../format/fields';
import { isBackupId } from '../format/ids';
import { MANIFEST_FORMAT, MANIFEST_MAX_BYTES } from '../format/manifest';
import { MANIFEST_2_FORMAT } from '../format/manifest-2';
import type { Repository } from '../repository/types';

/** What the raw bytes of a manifest that does not read say it needs. */
export interface Needs {
	parent: string | null;
	holders: string[];
	/** Whether that is surely all: otherwise older format 2 backups stay. */
	complete: boolean;
	/** Whether the bytes call themselves format 2. */
	format2: boolean;
}

const NOTHING_KNOWN: Needs = {
	parent: null,
	holders: [],
	complete: false,
	format2: false,
};

/**
 * `parent` and `holders` as the raw JSON has them. Untrusted — the manifest
 * did not read — so it only ever keeps more. It says all it needs only when it
 * is this very backup's, no signature failed, and it is format 1 or has a
 * well-formed list of holders.
 */
function needsIn(
	ctx: BackupContext,
	id: string,
	value: unknown,
	unsigned: boolean,
): Needs {
	if (!isRecord(value)) return NOTHING_KNOWN;
	const older = (other: unknown): other is string =>
		isBackupId(other) && other < id;
	const parent = older(value['parent']) ? value['parent'] : null;
	const listed = Array.isArray(value['holders']) ? value['holders'] : undefined;
	const holders = (listed ?? []).flatMap((holder: unknown) =>
		isRecord(holder) && older(holder['id']) ? [holder['id']] : [],
	);
	const said =
		listed === undefined
			? value['format'] === MANIFEST_FORMAT && value['holders'] === undefined
			: holders.length === listed.length;
	return {
		parent,
		holders,
		complete:
			said && !unsigned && value['id'] === id && value['backup'] === ctx.backup,
		format2: value['format'] === MANIFEST_2_FORMAT,
	};
}

/** What the unreadable manifest of `id` needs, as far as it can be told. */
export async function needsOfUnreadable(
	ctx: BackupContext,
	repository: Repository,
	id: string,
	error: BackupError,
	gate: Gate,
): Promise<Needs> {
	const stream = await repository.get(keyOf(ctx, id, MANIFEST));
	if (!stream) return NOTHING_KNOWN;
	try {
		const bytes = await upTo(stream, MANIFEST_MAX_BYTES + 1);
		if (bytes.length > MANIFEST_MAX_BYTES) return NOTHING_KNOWN;
		const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
		return needsIn(ctx, id, value, error.code === 'SIGNATURE');
	} catch {
		// An aborted read is not a manifest that names nothing.
		gate.check();
		return NOTHING_KNOWN;
	}
}
