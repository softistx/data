import { type BackupContext, keyOf } from '../../backups/context';
import { type At, MANIFEST, SIGNATURE } from '../../backups/read';
import type { ObjectVersion, RepositoryHistory } from '../../repository/types';
import { createReader } from './candidates';
import { choose } from './choose';
import { type KeyState, sameContent, statesOf, visible } from './states';
import type { Candidate } from './types';

/** One key to write again, from one of its versions. */
export interface Write {
	key: string;
	version: ObjectVersion;
}

/** A backup to bring back. */
export interface Plan {
	id: string;
	candidate: Candidate;
	/** In the order to write them: the manifest last. */
	writes: Write[];
}

export async function planOf(
	ctx: BackupContext,
	at: At,
	history: RepositoryHistory,
	choice: string | undefined,
	pinned?: string,
): Promise<Plan> {
	const states = await statesOf(history, `${ctx.backup}/${at.id}/`);
	const reader = createReader(
		ctx,
		history,
		states,
		true,
		at.call,
		at.repository.name,
	);
	const candidate = await choose(ctx, at, reader, choice, pinned);
	const writes: Write[] = [];
	const differs = (state: KeyState | undefined, version: ObjectVersion) => {
		const current = visible(state);
		return !current || !sameContent(current, version);
	};
	for (const [key, version] of candidate.picks) {
		if (differs(states.get(key), version)) writes.push({ key, version });
	}
	const signature = keyOf(ctx, at.id, SIGNATURE);
	if (
		candidate.signature &&
		differs(states.get(signature), candidate.signature)
	) {
		writes.push({ key: signature, version: candidate.signature });
	}
	const manifest = keyOf(ctx, at.id, MANIFEST);
	const current = visible(states.get(manifest));
	if (
		!current ||
		(await reader.digest(manifest, current)) !== candidate.digest
	) {
		writes.push({ key: manifest, version: candidate.versions[0] });
	}
	return { id: at.id, candidate, writes };
}
