import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { rejectionMessage } from '../../test/rejection';
import { s3History } from './s3-history';
import type { S3Target } from './s3-request';
import type { ObjectVersion } from './types';

// A store that answers what each spec gives it, and records what was asked.
let answers: (() => Response)[] = [];
// Copied while the request lives: Bun empties its headers afterwards.
let asked: Headers[] = [];
const server = Bun.serve({
	port: 0,
	fetch(request) {
		asked.push(new Headers(request.headers));
		const answer = answers[Math.min(asked.length, answers.length) - 1];
		return answer ? answer() : new Response('', { status: 500 });
	},
});
afterAll(() => server.stop(true));
beforeEach(() => {
	asked = [];
	answers = [];
});

const SECRET = 'do-not-print-this-secret';
const target = (more: Partial<S3Target> = {}): S3Target => ({
	endpoint: server.url.origin,
	bucket: 'bucket',
	accessKeyId: 'AKIDEXAMPLE',
	secretAccessKey: SECRET,
	...more,
});

const history = (more: Partial<S3Target> = {}) =>
	s3History(target(more), '', (key) => key);

async function versions(of = history()): Promise<ObjectVersion[]> {
	const found: ObjectVersion[] = [];
	for await (const version of of.list('a/')) found.push(version);
	return found;
}

const listing = (body: string) => () =>
	new Response(`<ListVersionsResult xmlns="x">${body}</ListVersionsResult>`);

describe('a version listing', () => {
	test('reads XML entities back in keys and version ids', async () => {
		answers = [
			listing(
				'<IsTruncated>false</IsTruncated><Version><Key>a/b&amp;c&#x41;&#66;</Key>' +
					'<VersionId>v&lt;1&gt;</VersionId><ETag>&quot;abc&quot;</ETag></Version>',
			),
		];
		expect(await versions()).toMatchObject([
			{ key: 'a/b&cAB', versionId: 'v<1>', etag: 'abc' },
		]);
	});

	test.each([
		['another answer', () => new Response('<html>welcome</html>')],
		['no IsTruncated', listing('<Name>bucket</Name>')],
		['an IsTruncated of neither', listing('<IsTruncated>yes</IsTruncated>')],
	])('throws on %s rather than read it as empty', async (_, answer) => {
		answers = [answer];
		expect(await rejectionMessage(versions())).toBe(
			's3 repository: a version listing did not read',
		);
	});

	test('throws on a page that repeats its marker', async () => {
		answers = [
			listing(
				'<IsTruncated>true</IsTruncated><NextKeyMarker>a/k</NextKeyMarker>',
			),
		];
		expect(await rejectionMessage(versions())).toBe(
			's3 repository: a version listing repeated its page',
		);
		expect(asked).toHaveLength(2);
	});

	test('sends a session token, signed', async () => {
		answers = [listing('<IsTruncated>false</IsTruncated>')];
		await versions(history({ sessionToken: 'token-1' }));
		expect(asked[0]?.get('x-amz-security-token')).toBe('token-1');
		expect(asked[0]?.get('authorization')).toContain('x-amz-security-token');
	});

	test('names no credential in a refusal', async () => {
		answers = [
			() =>
				new Response(
					'<Error><Code>AccessDenied</Code><Message>AKIDEXAMPLE</Message></Error>',
					{ status: 403 },
				),
		];
		for (const message of [
			await rejectionMessage(versions(history({ sessionToken: 'token-1' }))),
			await rejectionMessage(history().get('a/k', 'v1')),
		]) {
			expect(message).toContain('403 AccessDenied');
			expect(message).not.toContain('AKIDEXAMPLE');
			expect(message).not.toContain(SECRET);
			expect(message).not.toContain('token-1');
		}
	});

	test('does not follow a redirect', async () => {
		answers = [
			() =>
				new Response('', {
					status: 307,
					headers: { location: `${server.url.origin}/elsewhere` },
				}),
		];
		expect(await rejectionMessage(versions())).toContain('307');
		expect(asked).toHaveLength(1);
	});

	test('a version that is gone reads as undefined', async () => {
		answers = [() => new Response('', { status: 404 })];
		expect(await history().get('a/k', 'v1')).toBeUndefined();
	});

	test.each([
		'https://s3.example.com/path',
		'https://s3.example.com?x=1',
		`https://user:${SECRET}@s3.example.com`,
		'not a url',
	])('refuses the endpoint %s, without repeating it', (endpoint) => {
		let message = '';
		try {
			history({ endpoint });
		} catch (error) {
			expect(error).toBeInstanceOf(TypeError);
			message = (error as Error).message;
		}
		expect(message).toContain('must be an origin');
		expect(message).not.toContain(SECRET);
	});
});
