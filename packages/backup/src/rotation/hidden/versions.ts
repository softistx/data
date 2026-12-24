import type { BackupContext } from '../../backups/context';
import { BackupError } from '../../errors/backup-error';
import { upTo } from '../../files/streams';
import type { StoredObject } from '../../format/manifest';
import type { ObjectVersion, RepositoryHistory } from '../../repository/types';
import { currentFirst, type KeyState, sameContent } from './states';

/** The kept versions of one repository, read and compared. */
export interface Versions {
	/** The SHA-256 of one version, `undefined` when it outgrows its size. */
	digest(key: string, version: ObjectVersion): Promise<string | undefined>;
	/** One version's bytes, read no further than `max`. */
	bytesOf(
		key: string,
		version: ObjectVersion,
		max: number,
	): Promise<Uint8Array>;
	/** The version of `key` that holds what `object` says. */
	pick(key: string, object: StoredObject): Promise<ObjectVersion | undefined>;
}

/** `deep`, `call` and `repository` are as `createReader` takes them. */
export function readVersions(
	ctx: BackupContext,
	history: RepositoryHistory,
	states: ReadonlyMap<string, KeyState>,
	deep: boolean,
	call: string,
	repository: string,
): Versions {
	const digests = new Map<string, Promise<string | undefined>>();

	const read = async (
		key: string,
		version: ObjectVersion,
	): Promise<ReadableStream<Uint8Array>> => {
		const stream = await history.get(key, version.versionId);
		if (stream) return stream;
		throw new BackupError(
			`${call} on "${ctx.backup}": a version the store listed could not be ` +
				`read (repository "${repository}")`,
			{
				code: 'INTEGRITY',
				backup: ctx.backup,
				id: key.slice(ctx.backup.length + 1).split('/')[0],
				repository,
			},
		);
	};

	const hash = async (
		key: string,
		version: ObjectVersion,
	): Promise<string | undefined> => {
		const stream = await read(key, version);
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
	): Promise<Uint8Array> => upTo(await read(key, version), max);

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

	return { digest, bytesOf, pick };
}
