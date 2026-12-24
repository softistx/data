import { type BackupContext, keyOf } from '../../backups/context';
import { type At, MANIFEST } from '../../backups/read';
import type { BackupError } from '../../errors/backup-error';
import { MANIFEST_MAX_BYTES } from '../../format/manifest';
import type { ObjectVersion, RepositoryHistory } from '../../repository/types';
import { check } from './check';
import type { KeyState } from './states';
import type { Candidate, Evaluation } from './types';
import { readVersions } from './versions';

export interface Reader {
	/** The SHA-256 of one version, `undefined` when it outgrows its size. */
	digest(key: string, version: ObjectVersion): Promise<string | undefined>;
	/** Every manifest version of one backup, checked. */
	evaluate(at: At): Promise<Evaluation>;
}

/**
 * Reads a backup from the versions a store keeps. A version is chosen by
 * what the manifest says it holds, never by its age. A version the store
 * listed and then does not give throws: passed over, another would be taken
 * in its place.
 *
 * `deep` reads every object to check its digest. Without it, a key that
 * only ever held one content is taken at its size: enough to list, not to
 * write back.
 */
export function createReader(
	ctx: BackupContext,
	history: RepositoryHistory,
	states: ReadonlyMap<string, KeyState>,
	deep: boolean,
	call: string,
	repository: string,
): Reader {
	const kept = readVersions(ctx, history, states, deep, call, repository);

	return {
		digest: kept.digest,
		async evaluate(at) {
			const key = keyOf(ctx, at.id, MANIFEST);
			const versions = states.get(key)?.versions ?? [];
			const byDigest = new Map<string, Candidate | undefined>();
			const candidates: Candidate[] = [];
			let refusal: BackupError | undefined;
			for (const version of versions) {
				const bytes = await kept.bytesOf(key, version, MANIFEST_MAX_BYTES + 1);
				const sha256 = new Bun.CryptoHasher('sha256')
					.update(bytes)
					.digest('hex');
				if (byDigest.has(sha256)) {
					byDigest.get(sha256)?.versions.push(version);
					continue;
				}
				const checked = await check(ctx, states, kept, at, bytes);
				if ('refusal' in checked) {
					refusal ??= checked.refusal;
					byDigest.set(sha256, undefined);
					continue;
				}
				const candidate: Candidate = {
					versions: [version],
					digest: sha256,
					...checked,
				};
				refusal ??= candidate.missing;
				byDigest.set(sha256, candidate);
				candidates.push(candidate);
			}
			return { candidates, versions, refusal };
		},
	};
}
