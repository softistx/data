import type { Manifest, StoredObject } from '../format/manifest';
import { type BackupContext, keyOf } from './context';
import { type At, failure, stage } from './read';

/** Which older objects a light verify reads this time. */
export interface Rotation {
	slot: number;
	of: number;
}

function turnOf(object: StoredObject, { of }: Rotation): number {
	return Number.parseInt(object.sha256.slice(0, 8), 16) % of;
}

/** The size of every object of one backup, from one listing, if it can. */
async function sizesOf(
	ctx: BackupContext,
	at: At,
): Promise<Map<string, number> | undefined> {
	if (!at.repository.listSized) return undefined;
	const sizes = new Map<string, number>();
	for await (const { key, size } of at.repository.listSized(
		keyOf(ctx, at.id, ''),
	)) {
		sizes.set(key, size);
	}
	return sizes;
}

/**
 * Every object of the backup and of those it reads from, present at its size.
 * Read and hashed: its own objects, every catalog, and the share of the older
 * ones `rotation` names. A listed size is only the store's claim; only reading
 * proves the bytes. A repository that cannot list sizes has everything read.
 */
export async function checkLight(
	ctx: BackupContext,
	at: At,
	chain: ReadonlyMap<string, Manifest>,
	file: string,
	rotation: Rotation,
): Promise<StoredObject[]> {
	const checked: StoredObject[] = [];
	for (const manifest of chain.values()) {
		const held = { ...at, id: manifest.id };
		const own = manifest.id === at.id;
		const sizes = own ? undefined : await sizesOf(ctx, held);
		for (const object of [manifest.catalog, ...manifest.objects]) {
			const read =
				sizes === undefined ||
				object === manifest.catalog ||
				turnOf(object, rotation) === rotation.slot;
			if (
				sizes &&
				sizes.get(keyOf(ctx, manifest.id, object.key)) !== object.size
			) {
				throw failure(
					ctx,
					held,
					'INTEGRITY',
					'an object is missing or not at its size',
				);
			}
			if (read) await stage(ctx, held, object, file);
			checked.push(object);
		}
	}
	return checked;
}
