import { type BackupContext, keyOf } from '../../backups/context';
import { type At, failure, SIGNATURE } from '../../backups/read';
import { signedByAny } from '../../crypto/signing';
import type { BackupError } from '../../errors/backup-error';
import { MANIFEST_MAX_BYTES, readManifest } from '../../format/manifest';
import type { ObjectVersion } from '../../repository/types';
import { currentFirst, type KeyState, sameContent } from './states';
import type { Candidate } from './types';
import type { Versions } from './versions';

async function signatureOf(
	ctx: BackupContext,
	states: ReadonlyMap<string, KeyState>,
	{ bytesOf }: Versions,
	id: string,
	manifest: Uint8Array,
): Promise<Pick<Candidate, 'signature' | 'unsettled'> | undefined> {
	const key = keyOf(ctx, id, SIGNATURE);
	const state = states.get(key);
	if (ctx.trusted.length > 0) {
		for (const version of currentFirst(state)) {
			const bytes = await bytesOf(key, version, 65);
			if (signedByAny(ctx.trusted, manifest, bytes)) {
				return { signature: version, unsettled: false };
			}
		}
		return undefined;
	}
	const versions = state?.versions ?? [];
	const [oldest] = versions;
	const several =
		oldest !== undefined &&
		versions.some((version) => !sameContent(version, oldest));
	return { signature: several ? undefined : oldest, unsettled: several };
}

/** One `manifest.json` version’s bytes: a candidate, or why it is none. */
export async function check(
	ctx: BackupContext,
	states: ReadonlyMap<string, KeyState>,
	kept: Versions,
	at: At,
	bytes: Uint8Array,
): Promise<Omit<Candidate, 'versions' | 'digest'> | { refusal: BackupError }> {
	const no = (code: 'INTEGRITY' | 'SIGNATURE', what: string) => ({
		refusal: failure(ctx, at, code, what),
	});
	if (bytes.length > MANIFEST_MAX_BYTES) {
		return no('INTEGRITY', 'the manifest is larger than 64 MiB');
	}
	const signed = await signatureOf(ctx, states, kept, at.id, bytes);
	if (!signed) return no('SIGNATURE', 'no trusted key signed the manifest');
	const manifest = readManifest(new TextDecoder().decode(bytes));
	if (typeof manifest === 'string') {
		return no('INTEGRITY', `the manifest is unreadable: ${manifest}`);
	}
	if (manifest.backup !== ctx.backup || manifest.id !== at.id) {
		return no('INTEGRITY', 'the manifest is another backup’s');
	}
	const picks = new Map<string, ObjectVersion>();
	let missing: BackupError | undefined;
	for (const object of [...manifest.objects, manifest.catalog]) {
		const key = keyOf(ctx, at.id, object.key);
		const version = await kept.pick(key, object);
		if (!version) {
			missing = no(
				'INTEGRITY',
				'an object is missing: no version the store keeps matches the manifest',
			).refusal;
			break;
		}
		picks.set(key, version);
	}
	return { manifest, picks, missing, ...signed };
}
