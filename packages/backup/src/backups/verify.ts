import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Decrypter } from 'age-encryption';
import { type Gate, gateOf, underGate } from '../abort/gate';
import { chainOf, openEntry } from '../chain/view';
import { decrypterFor } from '../crypto/keys';
import type { Manifest, StoredObject } from '../format/manifest';
import { type BackupContext, repositoryOf } from './context';
import { checkLight, type Rotation } from './light';
import { type At, fetchCatalog, fetchManifest, stage } from './read';

export interface VerifyOptions {
	/** The repository to check, by name. The first one by default. */
	from?: string | undefined;
	/**
	 * Age secret keys. Without them, every object's size and SHA-256 are
	 * checked against the manifest, which needs no key and proves the
	 * repository holds what was written. With them, every entry is also
	 * decrypted, decompressed and checked against what the source gave.
	 */
	identities?: readonly string[] | undefined;
	/**
	 * `full`, the default, reads every object. `light` checks the signatures
	 * and the pinned manifests, lists each backup read from once for the sizes
	 * of its objects, and reads only this backup's objects, every catalog and
	 * a share of the others. It takes no key: nothing is decrypted.
	 */
	depth?: 'full' | 'light' | undefined;
	/**
	 * With `depth: 'light'`, which older objects to read this time: those whose
	 * first 8 digest hex digits leave `slot` modulo `of`. Running every slot
	 * from 0 to `of - 1` reads each once. All of them by default.
	 */
	rotation?: { slot: number; of: number } | undefined;
	/** Ends the call with `ABORTED`, even while a repository does not answer. */
	signal?: AbortSignal | undefined;
}

/** What `verify` checked. */
export interface Verified {
	id: string;
	repository: string;
	/**
	 * The backups it read: this one, then each one it builds on (format 1)
	 * or references (format 2), newest first. Just this one for a full backup.
	 */
	chain: string[];
	/** Objects checked, the catalog included. */
	objects: number;
	/** Their encrypted bytes. */
	storedSize: number;
	/** Whether the entries were decrypted and checked too. */
	decrypted: boolean;
	/** Whether the manifest's signature was checked: trusted keys are set. */
	signatureChecked: boolean;
}

/** Every object of every backup of the chain, against its manifest. */
async function stageAll(
	ctx: BackupContext,
	at: At,
	chain: ReadonlyMap<string, Manifest>,
	file: string,
): Promise<StoredObject[]> {
	const checked: StoredObject[] = [];
	for (const manifest of chain.values()) {
		for (const object of [manifest.catalog, ...manifest.objects]) {
			await stage(ctx, { ...at, id: manifest.id }, object, file);
			checked.push(object);
		}
	}
	return checked;
}

/** The catalog, then every entry it lists, wherever stored, decrypted. */
async function openAll(
	ctx: BackupContext,
	at: At,
	chain: ReadonlyMap<string, Manifest>,
	decrypter: Decrypter,
	file: string,
	gate: Gate,
): Promise<StoredObject[]> {
	const manifest = chain.get(at.id) as Manifest;
	const catalog = await fetchCatalog(ctx, at, manifest, decrypter, file);
	const checked: StoredObject[] = [manifest.catalog];
	for (const entry of catalog.entries) {
		const { stream, object } = await openEntry(
			ctx,
			at,
			chain,
			entry,
			decrypter,
			file,
		);
		for await (const _ of gate.stream(stream)) {
			// Read to the end: the checks run as the bytes go through.
		}
		checked.push(object);
	}
	return checked;
}

/** The rotation of a light verify, or nothing for a full one. */
function lightOf(
	ctx: BackupContext,
	{ depth = 'full', rotation, identities }: VerifyOptions,
): Rotation | undefined {
	const refuse = (what: string): never => {
		throw new TypeError(`verify on "${ctx.backup}": ${what}`);
	};
	if (depth !== 'full' && depth !== 'light') {
		refuse('depth must be full or light');
	}
	if (depth === 'full') {
		return rotation === undefined
			? undefined
			: refuse('rotation goes with depth: light');
	}
	if (identities !== undefined) refuse('depth: light takes no identities');
	const { slot, of } = rotation ?? { slot: 0, of: 1 };
	if (!Number.isSafeInteger(of) || of < 1) {
		refuse('rotation.of must be a whole number, 1 or more');
	}
	if (!Number.isSafeInteger(slot) || slot < 0 || slot >= of) {
		refuse('rotation.slot must be a whole number from 0 to of - 1');
	}
	return { slot, of };
}

/**
 * Reads a whole backup back from one repository and checks it, rejecting
 * with `INTEGRITY` at the first object that differs — with the backups it
 * builds on: what a restore of it would read. Without a key, every object
 * of every backup of the chain is checked against its manifest; with one,
 * every entry the backup lists, wherever it is stored. Nothing is written
 * anywhere but the staging folder.
 */
export async function verifyBackup(
	ctx: BackupContext,
	id: string,
	options: VerifyOptions = {},
): Promise<Verified> {
	const gate = gateOf(ctx, 'verify', options.signal, id);
	return underGate(gate, () => verify(gate.scope(ctx), id, options, gate));
}

async function verify(
	ctx: BackupContext,
	id: string,
	options: VerifyOptions,
	gate: Gate,
): Promise<Verified> {
	const at: At = {
		call: 'verify',
		id,
		repository: repositoryOf(ctx, options.from, 'verify'),
	};
	const light = lightOf(ctx, options);
	const decrypter =
		options.identities === undefined
			? undefined
			: decrypterFor(options.identities, 'verify');
	const manifest = await fetchManifest(ctx, at);
	const chain = await chainOf(ctx, at, manifest);
	const folder = await mkdtemp(join(ctx.tmpDir, 'nxgt-verify-'));
	try {
		const file = join(folder, 'object.age');
		const checked = light
			? await checkLight(ctx, at, chain, file, light)
			: decrypter
				? await openAll(ctx, at, chain, decrypter, file, gate)
				: await stageAll(ctx, at, chain, file);
		return {
			id,
			repository: at.repository.name,
			chain: [...chain.keys()],
			objects: checked.length,
			storedSize: checked.reduce((sum, o) => sum + o.size, 0),
			decrypted: decrypter !== undefined,
			signatureChecked: ctx.trusted.length > 0,
		};
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}
