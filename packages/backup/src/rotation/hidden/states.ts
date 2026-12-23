import type { BackupContext } from '../../backups/context';
import type {
	ObjectVersion,
	Repository,
	RepositoryHistory,
} from '../../repository/types';

/** One key, as the store's versions tell it. */
export interface KeyState {
	/** The latest version or delete marker. */
	current: ObjectVersion | undefined;
	/** Every version still kept, oldest first; no markers. */
	versions: ObjectVersion[];
}

export function historyOf(
	ctx: BackupContext,
	repository: Repository,
	call: string,
): RepositoryHistory {
	if (!repository.history) {
		throw new TypeError(
			`${call} on "${ctx.backup}": the repository keeps no history ` +
				`(repository "${repository.name}")`,
		);
	}
	return repository.history;
}

export async function statesOf(
	history: RepositoryHistory,
	prefix: string,
): Promise<Map<string, KeyState>> {
	const states = new Map<string, KeyState>();
	for await (const version of history.list(prefix)) {
		const state = states.get(version.key) ?? {
			current: undefined,
			versions: [],
		};
		if (version.latest) state.current = version;
		// Listed newest first.
		if (!version.hidden) state.versions.unshift(version);
		states.set(version.key, state);
	}
	return states;
}

/** The version a reader sees, if the key is not hidden. */
export function visible(
	state: KeyState | undefined,
): ObjectVersion | undefined {
	const current = state?.current;
	return current && !current.hidden ? current : undefined;
}

/**
 * Whether two versions surely hold the same bytes, from the listing alone.
 * Without an `etag` to compare, they are taken as different.
 */
export function sameContent(a: ObjectVersion, b: ObjectVersion): boolean {
	if (a.versionId === b.versionId) return true;
	return a.etag !== undefined && a.etag === b.etag && a.size === b.size;
}

/** Whether the key is hidden, or ever held other bytes than it holds now. */
export function diverged(state: KeyState): boolean {
	const current = visible(state);
	if (!current) return true;
	return state.versions.some((version) => !sameContent(version, current));
}

/** The visible version first, then the others, oldest first. */
export function currentFirst(state: KeyState | undefined): ObjectVersion[] {
	if (!state) return [];
	const current = visible(state);
	return current
		? [
				current,
				...state.versions.filter((v) => v.versionId !== current.versionId),
			]
		: state.versions;
}
