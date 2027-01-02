import type { BackupContext } from '../../backups/context';
import { type At, failure } from '../../backups/read';
import { BackupError } from '../../errors/backup-error';
import type { Reader } from './candidates';
import type { Candidate } from './types';

function ambiguous(
	ctx: BackupContext,
	at: At,
	what: string,
	candidates: readonly Candidate[],
): BackupError {
	const list = candidates
		.map(({ versions: [first], missing }) => {
			const note = missing ? ' (not all its objects are there)' : '';
			return `${first.versionId} of ${first.at.toISOString()}${note}`;
		})
		.join(', ');
	return new BackupError(
		`${at.call} on "${ctx.backup}": ${what}: ${list} ` +
			`(repository "${at.repository.name}")`,
		{
			code: 'AMBIGUOUS',
			backup: ctx.backup,
			id: at.id,
			repository: at.repository.name,
			versions: candidates.map(({ versions: [first] }) => ({
				versionId: first.versionId,
				at: first.at,
			})),
		},
	);
}

/**
 * The manifest `unhide` brings back: the one chosen, or the only one.
 * `create` writes one per id, so two that differ are never settled here,
 * signed or not: whoever took the writer's host holds its signing key.
 */
export async function choose(
	ctx: BackupContext,
	at: At,
	reader: Reader,
	choice: string | undefined,
	/** The digest of the manifest a referrer was made with, which settles it. */
	pinned?: string,
): Promise<Candidate> {
	const { candidates, versions, refusal } = await reader.evaluate(at);
	if (versions.length === 0) {
		throw failure(ctx, at, 'NOT_FOUND', 'no backup with that id');
	}
	if (pinned !== undefined) {
		const made = candidates.find((c) => c.digest === pinned);
		if (made && !made.missing) return made;
		throw (
			made?.missing ??
			failure(
				ctx,
				at,
				'INTEGRITY',
				'no version the store keeps is the one referenced',
			)
		);
	}
	if (choice !== undefined) {
		const chosen = candidates.find((c) =>
			c.versions.some((v) => v.versionId === choice),
		);
		if (chosen && !chosen.missing) return chosen;
		if (!versions.some((v) => v.versionId === choice)) {
			throw failure(ctx, at, 'NOT_FOUND', 'no manifest version with that id');
		}
		throw failure(
			ctx,
			at,
			'INTEGRITY',
			'the chosen manifest version does not read, verify or match its objects',
		);
	}
	if (candidates.length > 1) {
		throw ambiguous(
			ctx,
			at,
			'several manifests differ; choose one with `manifests`',
			candidates,
		);
	}
	const [only] = candidates;
	if (!only) {
		throw refusal ?? failure(ctx, at, 'INTEGRITY', 'the manifest is gone');
	}
	if (only.missing) throw only.missing;
	return only;
}
