import { isKeyPath } from './keys';
import { checkEndpoint, type S3Target, s3Request } from './s3-request';
import type { ObjectVersion, RepositoryHistory } from './types';

const ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
};

const unescapeXml = (text: string): string =>
	text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, name: string) => {
		if (name.startsWith('#x')) {
			return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
		}
		if (name.startsWith('#')) {
			return String.fromCodePoint(Number(name.slice(1)));
		}
		return ENTITIES[name] ?? whole;
	});

function tag(xml: string, name: string): string | undefined {
	const found = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
	return found ? unescapeXml(found[1] as string) : undefined;
}

/** The store's refusal, by its code: never the request, which holds the keys. */
async function refused(what: string, response: Response): Promise<Error> {
	const code = tag(await response.text(), 'Code') ?? 'no code';
	return Object.assign(
		new Error(`s3 repository: ${what} was refused: ${response.status} ${code}`),
		{ code },
	);
}

interface Page {
	versions: ObjectVersion[];
	next: Record<string, string> | undefined;
}

/** One page of `ListObjectVersions`, keys still under the repository's `base`. */
function readPage(xml: string, base: string): Page {
	const versions: ObjectVersion[] = [];
	for (const [, kind, body = ''] of xml.matchAll(
		/<(Version|DeleteMarker)>([\s\S]*?)<\/\1>/g,
	)) {
		const key = tag(body, 'Key');
		const versionId = tag(body, 'VersionId');
		if (key === undefined || versionId === undefined) {
			throw new Error('s3 repository: a version listing did not read');
		}
		versions.push({
			key: key.slice(base.length),
			versionId,
			hidden: kind === 'DeleteMarker',
			latest: tag(body, 'IsLatest') === 'true',
			at: new Date(tag(body, 'LastModified') ?? 0),
			size: Number(tag(body, 'Size') ?? 0),
			etag: tag(body, 'ETag')?.replaceAll('"', ''),
		});
	}
	const truncated = tag(xml, 'IsTruncated');
	// Anything else answering 200 would otherwise read as an empty bucket.
	if (
		!/<ListVersionsResult[\s>]/.test(xml) ||
		(truncated !== 'true' && truncated !== 'false')
	) {
		throw new Error('s3 repository: a version listing did not read');
	}
	if (truncated === 'false') return { versions, next: undefined };
	const keyMarker = tag(xml, 'NextKeyMarker');
	if (keyMarker === undefined) {
		// Stopping here would be a listing that looks whole.
		throw new Error(
			's3 repository: a listing page was cut short with no way to go on',
		);
	}
	const versionMarker = tag(xml, 'NextVersionIdMarker');
	return {
		versions,
		next: {
			'key-marker': keyMarker,
			...(versionMarker ? { 'version-id-marker': versionMarker } : {}),
		},
	};
}

/**
 * The versions a versioned bucket keeps, by signed requests of its own.
 * `base` is the repository's prefix with its slash, and `keyOf` checks a key
 * and puts it under it.
 */
export function s3History(
	target: S3Target,
	base: string,
	keyOf: (key: string) => string,
): RepositoryHistory {
	checkEndpoint(target.endpoint);
	return {
		list(listed) {
			const trimmed = listed.endsWith('/') ? listed.slice(0, -1) : listed;
			if (trimmed !== '' && !isKeyPath(trimmed)) {
				throw new TypeError('s3 repository: a key is not a relative path');
			}
			return (async function* () {
				let next: Record<string, string> | undefined = {};
				const asked = new Set<string>();
				while (next) {
					const response = await s3Request(target, 'GET', '', {
						versions: '',
						prefix: `${base}${listed}`,
						...next,
					});
					if (!response.ok) {
						throw await refused('a version listing', response);
					}
					const page: Page = readPage(await response.text(), base);
					yield* page.versions;
					next = page.next;
					if (next) {
						const marker = JSON.stringify(next);
						if (asked.has(marker)) {
							// The same page again would never end.
							throw new Error(
								's3 repository: a version listing repeated its page',
							);
						}
						asked.add(marker);
					}
				}
			})();
		},
		async get(key, versionId) {
			const response = await s3Request(target, 'GET', keyOf(key), {
				versionId,
			});
			if (response.status === 404) {
				await response.body?.cancel();
				return undefined;
			}
			if (!response.ok) throw await refused('reading a version', response);
			return response.body ?? new Response('').body ?? undefined;
		},
	};
}
