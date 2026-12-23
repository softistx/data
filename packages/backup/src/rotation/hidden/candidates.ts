import { type BackupContext, keyOf } from '../../backups/context';
import { type At, failure, MANIFEST, SIGNATURE } from '../../backups/read';
import { signedByAny } from '../../crypto/signing';
import type { BackupError } from '../../errors/backup-error';
import { upTo } from '../../files/streams';
import {
	MANIFEST_MAX_BYTES,
	type Manifest,
	readManifest,
	type StoredObject,
} from '../../format/manifest';
import type { ObjectVersion, RepositoryHistory } from '../../repository/types';
import { currentFirst, type KeyState, sameContent } from './states';

/** One manifest a backup could be: read, verified, its objects all there. */
export interface Candidate {
	/** Every version of `manifest.json` with these bytes, oldest first. */
	versions: [ObjectVersion, ...ObjectVersion[]];
	digest: string;
	manifest: Manifest;
	/** The signature to keep beside it, if one was written. */
	signature: ObjectVersion | undefined;
	/**
	 * With no trusted key, the signatures written when they differ: nothing
	 * says which one signs this manifest. Empty otherwise.
	 */
	unsettled: ObjectVersion[];
	/** For each object's key, the version that holds what the manifest says. */
	picks: Map<string, ObjectVersion>;
}

export interface Evaluation {
	/** Oldest first. */
	valid: Candidate[];
	/** Every version of `manifest.json`, readable or not, oldest first. */
	versions: ObjectVersion[];
	/** Why the oldest one that is not valid is not. */
	refusal: BackupError | undefined;
}

export interface Reader {
	/** The SHA-256 of one version, or `undefined` when it is gone. */
	digest(key: string, version: ObjectVersion): Promise<string | undefined>;
	/** Every manifest version of one backup, checked. */
	evaluate(at: At): Promise<Evaluation>;
}

/**
 * Reads a backup from the versions a store keeps. A version is chosen by
 * what the manifest says it holds, never by its age.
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
): Reader {
	const digests = new Map<string, Promise<string | undefined>>();

	const hash = async (
		key: string,
		version: ObjectVersion,
	): Promise<string | undefined> => {
		const stream = await history.get(key, version.versionId);
		if (!stream) return undefined;
		const hasher = new Bun.CryptoHasher('sha256');
		let size = 0;
		for await (const chunk of stream) {
			size += chunk.byteLength;
			// A store that sends more than it listed is not read to the end.
			if (size > version.size) return undefined;
			hasher.update(chunk);
		}
		return hasher.digest('hex');
	};

	const digest = (
		key: string,
		version: ObjectVersion,
	): Promise<string | undefined> => {
		const id = `${version.versionId}\n${key}`;
		const known = digests.get(id) ?? hash(key, version);
		digests.set(id, known);
		return known;
	};

	const bytesOf = async (
		key: string,
		version: ObjectVersion,
		max: number,
	): Promise<Uint8Array | undefined> => {
		const stream = await history.get(key, version.versionId);
		return stream && upTo(stream, max);
	};

	const pick = async (
		key: string,
		object: StoredObject,
	): Promise<ObjectVersion | undefined> => {
		const state = states.get(key);
		const [first] = state?.versions ?? [];
		const uniform =
			first !== undefined &&
			state?.versions.every((version) => sameContent(version, first));
		for (const version of currentFirst(state)) {
			if (version.size !== object.size) continue;
			if (!deep && uniform) return version;
			if ((await digest(key, version)) === object.sha256) return version;
		}
		return undefined;
	};

	const signatureOf = async (
		id: string,
		manifest: Uint8Array,
	): Promise<Pick<Candidate, 'signature' | 'unsettled'> | undefined> => {
		const key = keyOf(ctx, id, SIGNATURE);
		const state = states.get(key);
		if (ctx.trusted.length > 0) {
			for (const version of currentFirst(state)) {
				const bytes = await bytesOf(key, version, 65);
				if (bytes && signedByAny(ctx.trusted, manifest, bytes)) {
					return { signature: version, unsettled: [] };
				}
			}
			return undefined;
		}
		const versions = state?.versions ?? [];
		const [oldest] = versions;
		const several =
			oldest !== undefined &&
			versions.some((version) => !sameContent(version, oldest));
		return { signature: oldest, unsettled: several ? versions : [] };
	};

	const check = async (
		at: At,
		bytes: Uint8Array,
	): Promise<
		Omit<Candidate, 'versions' | 'digest'> | { refusal: BackupError }
	> => {
		const no = (code: 'INTEGRITY' | 'SIGNATURE', what: string) => ({
			refusal: failure(ctx, at, code, what),
		});
		if (bytes.length > MANIFEST_MAX_BYTES) {
			return no('INTEGRITY', 'the manifest is larger than 64 MiB');
		}
		const signed = await signatureOf(at.id, bytes);
		if (!signed) return no('SIGNATURE', 'no trusted key signed the manifest');
		const manifest = readManifest(new TextDecoder().decode(bytes));
		if (typeof manifest === 'string') {
			return no('INTEGRITY', `the manifest is unreadable: ${manifest}`);
		}
		if (manifest.backup !== ctx.backup || manifest.id !== at.id) {
			return no('INTEGRITY', 'the manifest is another backup’s');
		}
		const picks = new Map<string, ObjectVersion>();
		for (const object of [...manifest.objects, manifest.catalog]) {
			const key = keyOf(ctx, at.id, object.key);
			const version = await pick(key, object);
			if (!version) {
				return no(
					'INTEGRITY',
					'an object is missing: no version the store keeps matches the manifest',
				);
			}
			picks.set(key, version);
		}
		return { manifest, picks, ...signed };
	};

	return {
		digest,
		async evaluate(at) {
			const key = keyOf(ctx, at.id, MANIFEST);
			const versions = states.get(key)?.versions ?? [];
			const byDigest = new Map<string, Candidate | undefined>();
			const valid: Candidate[] = [];
			let refusal: BackupError | undefined;
			for (const version of versions) {
				const bytes = await bytesOf(key, version, MANIFEST_MAX_BYTES + 1);
				if (!bytes) continue;
				const sha256 = new Bun.CryptoHasher('sha256')
					.update(bytes)
					.digest('hex');
				if (byDigest.has(sha256)) {
					byDigest.get(sha256)?.versions.push(version);
					continue;
				}
				const checked = await check(at, bytes);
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
				byDigest.set(sha256, candidate);
				valid.push(candidate);
			}
			return { valid, versions, refusal };
		},
	};
}
