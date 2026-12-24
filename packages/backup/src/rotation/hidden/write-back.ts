import { type BackupContext, keyOf } from '../../backups/context';
import { type At, failure, stage } from '../../backups/read';
import { leaseLost } from '../../lock/run-locks';
import type { Repository, RepositoryHistory } from '../../repository/types';
import type { Plan } from './plan';

/** Writes again each key of one backup that is not what its manifest says. */
export async function writeBack(
	ctx: BackupContext,
	repository: Repository,
	history: RepositoryHistory,
	plan: Plan,
	file: string,
	held: () => boolean,
): Promise<void> {
	const { id, candidate } = plan;
	const { manifest } = candidate;
	const objects = new Map(
		[manifest.catalog, ...manifest.objects].map((object) => [
			keyOf(ctx, id, object.key),
			object,
		]),
	);
	for (const { key, version } of plan.writes) {
		const source: Repository = {
			...repository,
			name: repository.name,
			get: () => history.get(key, version.versionId),
		};
		const at: At = { call: 'unhide', id, repository: source };
		const object = objects.get(key);
		if (object) {
			// Checks the size and the digest against the manifest.
			await stage(ctx, at, object, file);
		} else {
			const stream = await source.get(key);
			if (!stream) throw failure(ctx, at, 'INTEGRITY', 'an object is missing');
			await Bun.write(file, new Response(stream));
		}
		if (!held()) throw leaseLost(ctx, 'unhide', id, repository.name);
		await repository.put(key, file);
	}
}
