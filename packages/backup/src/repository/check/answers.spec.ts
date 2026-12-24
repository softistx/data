import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { checkS3Bucket } from './check-s3-bucket';

/**
 * A store that answers what the spec says, for what SeaweedFS cannot be
 * made to: rights refused, a lock's two answers, a setting that will not read.
 */
type Script = (
	request: Request,
	query: URLSearchParams,
) => Response | undefined;

const refusal = (status: number, code: string): Response =>
	new Response(
		`<Error><Code>${code}</Code><Message>secret words</Message></Error>`,
		{ status },
	);

let script: Script = () => undefined;
let stored = '';

const store = Bun.serve({
	port: 0,
	async fetch(request) {
		const query = new URL(request.url).searchParams;
		if (request.method === 'PUT') stored = await request.text();
		const scripted = script(request, query);
		if (scripted) return scripted;
		if (request.method === 'PUT') {
			return new Response('', { headers: { 'x-amz-version-id': 'v1' } });
		}
		if (request.method === 'DELETE') return new Response(null, { status: 204 });
		if (query.has('versioning')) {
			return new Response('<VersioningConfiguration/>');
		}
		if (query.has('object-lock')) {
			return refusal(404, 'ObjectLockConfigurationNotFoundError');
		}
		if (query.has('list-type')) {
			return new Response(
				'<ListBucketResult><Key>.bucket-check</Key></ListBucketResult>',
			);
		}
		return new Response(stored);
	},
});
afterAll(() => store.stop(true));
beforeEach(() => {
	script = () => undefined;
});

const check = () =>
	checkS3Bucket({
		endpoint: `http://127.0.0.1:${store.port}`,
		bucket: 'b',
		accessKeyId: 'id',
		secretAccessKey: 'key',
	});

const onVersionDelete =
	(answer: () => Response): Script =>
	(request, query) =>
		request.method === 'DELETE' && query.has('versionId')
			? answer()
			: undefined;

describe('checkS3Bucket reads the answers', () => {
	test.each([
		['AccessDenied', 403, 'denied'],
		['InvalidRequest', 400, 'locked'],
		['ObjectLocked', 403, 'locked'],
		['InternalError', 500, 'failed'],
	] as const)('%s to a version delete is %s', async (code, status, answer) => {
		script = onVersionDelete(() => refusal(status, code));
		expect(await check()).toMatchObject({ deleteVersion: answer });
	});

	test('settings these credentials may not read are not off', async () => {
		script = (_, query) =>
			query.has('versioning') || query.has('object-lock')
				? refusal(403, 'AccessDenied')
				: undefined;
		expect(await check()).toMatchObject({
			versioning: 'not-allowed',
			retention: { state: 'not-allowed' },
		});
	});

	test('a refused write leaves what needs it not tried', async () => {
		script = (request) =>
			request.method === 'PUT' ? refusal(403, 'AccessDenied') : undefined;
		expect(await check()).toMatchObject({
			status: 'checked',
			write: 'refused',
			read: 'not-tried',
			list: 'ok',
			remove: 'not-tried',
			deleteVersion: 'not-tried',
		});
	});

	test('each right is answered on its own', async () => {
		script = (request, query) =>
			request.method !== 'PUT' && !query.has('versionId')
				? refusal(403, 'AccessDenied')
				: undefined;
		expect(await check()).toMatchObject({
			write: 'ok',
			read: 'refused',
			list: 'refused',
			remove: 'refused',
			deleteVersion: 'allowed',
		});
	});

	test('bytes that are not those written are not read', async () => {
		script = (request, query) =>
			request.method === 'GET' && [...query].length === 0
				? new Response('other')
				: undefined;
		expect(await check()).toMatchObject({ read: 'failed' });
	});

	test('the version of a suspended bucket is not tried', async () => {
		script = (request) =>
			request.method === 'PUT'
				? new Response('', { headers: { 'x-amz-version-id': 'null' } })
				: undefined;
		expect(await check()).toMatchObject({ deleteVersion: 'not-tried' });
	});

	test('a retention in years, under governance', async () => {
		script = (_, query) =>
			query.has('object-lock')
				? new Response(
						'<ObjectLockConfiguration><Rule><DefaultRetention><Mode>GOVERNANCE</Mode><Years>2</Years></DefaultRetention></Rule></ObjectLockConfiguration>',
					)
				: undefined;
		expect(await check()).toMatchObject({
			retention: {
				state: 'on',
				mode: 'governance',
				duration: { unit: 'years', count: 2 },
			},
		});
	});

	test('a lock configuration with no default rule is off', async () => {
		script = (_, query) =>
			query.has('object-lock')
				? new Response('<ObjectLockConfiguration></ObjectLockConfiguration>')
				: undefined;
		expect(await check()).toMatchObject({ retention: { state: 'off' } });
	});

	test('nothing of the store’s own words reaches the result', async () => {
		script = () => refusal(403, 'AccessDenied');
		const result = JSON.stringify(await check());
		expect(result).not.toMatch(/secret words|AccessDenied|127\.0\.0\.1/);
	});
});
