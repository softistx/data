import { join } from 'node:path';
import { signBytes } from '../crypto/signing';
import {
	MANIFEST_MAX_BYTES,
	type Manifest,
	readManifest,
} from '../format/manifest';
import { serializeManifest2 } from '../format/manifest-2';
import type { Lease } from '../lock/record';
import { keyOf } from './context';
import { nowhereLeft } from './entries';
import { MANIFEST, SIGNATURE } from './read';
import { putAll, type Run } from './run';

/** The manifest as written. A format 2 one this version refuses is not put. */
function textOf(run: Run, manifest: Manifest): string {
	if (manifest.format !== 'nxgt-backup/2') {
		return `${JSON.stringify(manifest, null, '\t')}\n`;
	}
	const text = serializeManifest2(manifest);
	const read = readManifest(text);
	if (typeof read === 'string') {
		throw new TypeError(
			`create on "${run.ctx.backup}": the manifest would not read back: ${read}`,
		);
	}
	return text;
}

/**
 * Puts the manifest, preceded by its signature when there is a signing
 * key: the signature is over the exact bytes written, and goes first so
 * that a manifest — which makes a backup exist — never stands unsigned.
 */
export async function putManifest(run: Run, manifest: Manifest): Promise<void> {
	const text = textOf(run, manifest);
	const bytes = new TextEncoder().encode(text);
	if (bytes.length > MANIFEST_MAX_BYTES) {
		throw new TypeError(
			`create on "${run.ctx.backup}": the manifest would be larger than 64 MiB; ` +
				'split the source into several backups',
		);
	}
	const manifestFile = join(run.folder, MANIFEST);
	await Bun.write(manifestFile, bytes);
	if (run.ctx.signer) {
		const signatureFile = join(run.folder, SIGNATURE);
		await Bun.write(signatureFile, signBytes(run.ctx.signer, bytes));
		await putAll(run, SIGNATURE, signatureFile);
	}
	await commit(run, manifestFile);
}

/**
 * Puts the manifest, which makes the backup exist: the last moment an abort
 * stops `create`. From here a put is given time to answer, and one
 * repository confirming it is a backup made. When none does before the
 * signal ends the wait, the manifest is removed, under the lock only: once
 * that is gone, another writer may build on this backup, and a whole one
 * left listed is the safe outcome.
 */
async function commit(run: Run, manifestFile: string): Promise<void> {
	const { gate } = run;
	gate.check();
	const puts: { lease: Lease; put: Promise<void> }[] = [];
	await putAll(run, MANIFEST, manifestFile, (repository, key, file, report) => {
		// `putAll` puts only where the lease is held.
		const lease = run.leases.get(repository.name) as Lease;
		const put = lease.awaiting(
			repository.put(key, file, report && { onProgress: report }),
		);
		puts.push({ lease, put });
		return gate.bounded(put);
	});
	gate.committed = !nowhereLeft(run);
	if (gate.committed || !gate.signal?.aborted) return;
	const key = keyOf(run.ctx, run.id, MANIFEST);
	await Promise.allSettled(
		puts.map(({ lease, put }) => {
			const remove = async () => {
				if (lease.held()) await lease.repository.delete(key);
			};
			// Again once the put answers: it may land after the first removal.
			void lease.awaiting(put.then(remove, remove));
			return gate.bounded(lease.awaiting(remove()));
		}),
	);
	gate.check();
}
