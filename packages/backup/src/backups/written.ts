import type { Base } from '../chain/base';
import { CATALOG_FORMAT } from '../format/catalog';
import { catalogLines } from '../format/catalog-2';
import { MANIFEST_FORMAT, type Manifest } from '../format/manifest';
import { type Holder, MANIFEST_2_FORMAT } from '../format/manifest-2';
import type { BackupSource } from '../source/types';
import type { Stored } from './entries';
import type { Run } from './run';

/** The catalog of what was stored, as the format being written has it. */
export function catalogText(
	run: Run,
	source: BackupSource,
	stored: Stored,
): string {
	const position =
		stored.position === undefined ? {} : { position: stored.position };
	if (run.ctx.format === 1) {
		return JSON.stringify({
			format: CATALOG_FORMAT,
			source: { kind: source.kind },
			entries: stored.entries,
			...position,
		});
	}
	return catalogLines(
		{ backup: run.ctx.backup, id: run.id, source: { kind: source.kind } },
		stored.entries,
		{ omitted: { vanished: 0, unreadable: 0 }, ...position },
	).join('');
}

/** The backups the entries point into, each with its manifest's digest. */
function holdersFor(stored: Stored, base: Base | undefined): Holder[] {
	const used = new Set(
		stored.entries.flatMap((entry) => (entry.in ? [entry.in] : [])),
	);
	return [...used]
		.sort()
		.map((id) => ({ id, sha256: base?.pins.get(id) as string }));
}

/** The manifest of a backup, its keys in the order the format writes them. */
export function manifestFor(
	run: Run,
	createdAt: Date,
	stored: Stored,
	base: Base | undefined,
	catalog: Manifest['catalog'],
): Manifest {
	const head = {
		backup: run.ctx.backup,
		id: run.id,
		createdAt: createdAt.toISOString(),
		kind: run.kind,
		parent: base?.manifest.id ?? null,
	};
	const rest = {
		recipients: [...run.ctx.recipients],
		compression: 'zstd' as const,
		catalog,
		objects: stored.objects,
	};
	if (run.ctx.format === 1) {
		return { format: MANIFEST_FORMAT, ...head, ...rest };
	}
	return {
		format: MANIFEST_2_FORMAT,
		...head,
		holders: holdersFor(stored, base),
		...rest,
	};
}
