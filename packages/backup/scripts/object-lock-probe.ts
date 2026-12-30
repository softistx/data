#!/usr/bin/env bun
/**
 * Replays, against any S3 endpoint, what an append-only backup relies on, and
 * prints what the store answered. Run it with the credentials the backup
 * host would hold:
 *
 *   S3_ENDPOINT=… S3_REGION=… S3_BUCKET=… \
 *   S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… \
 *   bun packages/backup/scripts/object-lock-probe.ts
 *
 * The bucket must have versioning and a default Object Lock retention. It
 * writes under `probe-<random>/`, and **what it writes stays locked** for the
 * bucket's retention: use a test bucket with a short one. Nothing secret is
 * printed.
 */
import { S3Client } from 'bun';
import { checkS3Bucket } from '../src/repository/check/check-s3-bucket';
import { s3Request } from '../src/repository/s3-request';

function env(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`object-lock-probe: set ${name}`);
	return value;
}

const target = {
	endpoint: env('S3_ENDPOINT'),
	bucket: env('S3_BUCKET'),
	region: process.env['S3_REGION'] || 'us-east-1',
	accessKeyId: env('S3_ACCESS_KEY_ID'),
	secretAccessKey: env('S3_SECRET_ACCESS_KEY'),
};
const client = new S3Client(target);
const run = `probe-${crypto.randomUUID().slice(0, 8)}`;

async function step(name: string, work: () => Promise<string>): Promise<void> {
	try {
		console.log(`${name}: ${await work()}`);
	} catch (error) {
		const code = (error as { code?: unknown }).code ?? 'error';
		console.log(`${name}: threw ${code}: ${(error as Error).message}`);
	}
}

async function answer(
	method: string,
	key: string,
	query: Record<string, string> = {},
): Promise<string> {
	const response = await s3Request(target, method, key, query);
	const text = await response.text();
	const code = /<Code>([^<]*)<\/Code>/.exec(text)?.[1];
	const marker = response.headers.get('x-amz-delete-marker');
	return [response.status, code, marker ? `delete-marker=${marker}` : undefined]
		.filter(Boolean)
		.join(' ');
}

async function versions(key: string): Promise<string[]> {
	const response = await s3Request(target, 'GET', '', {
		versions: '',
		prefix: key,
	});
	const text = await response.text();
	if (!response.ok) {
		throw Object.assign(new Error(`HTTP ${response.status}`), {
			code: /<Code>([^<]*)<\/Code>/.exec(text)?.[1],
		});
	}
	return [...text.matchAll(/<(Version|DeleteMarker)>([\s\S]*?)<\/\1>/g)].map(
		([, kind, body]) =>
			`${kind}:${/<VersionId>([^<]*)</.exec(body as string)?.[1]}`,
	);
}

const small = `${run}/small.age`;
const big = `${run}/big.age`;
const lock = `${run}/lock.json`;

// What the package's own check answers, deleting a version by id included.
await step('checkS3Bucket', async () =>
	JSON.stringify(await checkS3Bucket(target, { prefix: run })),
);
await step('PUT (Bun client.write, no lock header)', async () => {
	await client.write(small, new TextEncoder().encode('probe'));
	return `stored ${(await client.file(small).stat()).size} bytes`;
});
await step('multipart upload (Bun writer, 5 MiB parts)', async () => {
	const writer = client.file(big).writer({ partSize: 5 * 1024 * 1024 });
	const part = new Uint8Array(5 * 1024 * 1024);
	for (let i = 0; i < 2; i++) {
		void writer.write(part);
		await writer.flush();
	}
	void writer.write(new Uint8Array(1024));
	await writer.end();
	const stat = await client.file(big).stat();
	return `stored ${stat.size} bytes, etag ${stat.etag}`;
});
await step('retention of the PUT object', async () => {
	const response = await s3Request(target, 'GET', small, { retention: '' });
	const text = await response.text();
	return `${response.status} ${/<Mode>([^<]*)/.exec(text)?.[1] ?? /<Code>([^<]*)/.exec(text)?.[1]} ${/<RetainUntilDate>([^<]*)/.exec(text)?.[1] ?? ''}`;
});
let first: string | undefined;
await step('list versions before any delete', async () => {
	const found = await versions(small);
	first = found[0]?.split(':')[1];
	return found.join(' ') || 'none';
});
await step('DELETE without a version id', () => answer('DELETE', small));
await step('GET after that DELETE', () => answer('GET', small));
await step('ListObjectsV2 after that DELETE', async () => {
	const page = await client.list({ prefix: `${run}/` });
	return (page.contents ?? []).map((found) => found.key).join(' ') || 'empty';
});
await step('list versions after that DELETE', async () =>
	(await versions(small)).join(' '),
);
await step('GET the first version by id', () =>
	first
		? answer('GET', small, { versionId: first })
		: Promise.resolve('skipped: versions not listed'),
);
await step('DELETE the multipart object without a version id', () =>
	answer('DELETE', big),
);
// The package releases locks and prunes through `S3Client.delete`, and takes a
// resolved call to mean the store accepted it: a refusal has to reject.
await step('Bun client.delete (what the package calls)', async () => {
	await client.write(lock, new TextEncoder().encode('probe'));
	await client.delete(lock);
	return `resolved, so the store accepted it; the key is ${(await client.exists(lock)) ? 'still there' : 'gone'}`;
});
console.log(`wrote under ${run}/`);
