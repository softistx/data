import { describe, expect, test } from 'bun:test';
import { ObjectId } from 'mongodb';
import {
	avatars,
	buckets,
	collections,
	events,
	useMongo,
} from '../../test/wiring';
import { WiringError } from '../errors/wiring-error';
import { defineBucket } from '../gridfs';
import { defineMongo } from './config/define-mongo';
import { openMongo } from './open-mongo';

const { server, track } = useMongo('wiring-buckets');

const bucketMongo = async (more: { autoSync?: boolean } = {}) =>
	track(
		await openMongo(
			defineMongo({ uri: server.uri, collections, buckets, ...more }),
		),
	);

const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill);

/** What a collection holds, counted from outside the Mongo. */
const count = (name: string) => server.db.collection(name).countDocuments();

/** The indexes of a collection, by name; none when it is not there. */
const indexNames = async (name: string) =>
	(
		await server.db
			.collection(name)
			.indexes()
			.catch(() => [])
	).map((index) => index.name);

/**
 * The rejection of a promise, held where the promise is made: see docs/agents/testing.md,
 * "A spec that watches a promise reject".
 */
const rejection = (promise: Promise<unknown>): Promise<unknown> =>
	promise.then(
		() => {
			throw new Error('it resolved, and should have rejected');
		},
		(reason: unknown) => reason,
	);

describe('a bucket on the scope', () => {
	test('puts and gets a file, its metadata typed and coerced', async () => {
		const mongo = await bucketMongo();
		const userId = new ObjectId();
		const put = await mongo.db.avatars.put(bytes(3000), {
			filename: 'ada.png',
			metadata: { userId: userId.toHexString(), width: 64 },
		});
		const file = await mongo.db.avatars.get(put.id);
		expect(await file.bytes()).toEqual(bytes(3000));
		expect(file.filename).toBe('ada.png');
		expect(file.metadata.userId).toBeInstanceOf(ObjectId);
		expect(file.metadata.userId.equals(userId)).toBe(true);
		expect(await count('avatars.files')).toBe(1);
	});

	test('lists the buckets beside the collections, and nothing else', async () => {
		const mongo = await bucketMongo();
		expect(Object.keys(mongo.db)).toEqual([
			'users',
			'posts',
			'avatars',
			'uploads',
		]);
		expect('MAX_SIZE' in mongo.db).toBe(false);
		expect(mongo.db.avatars.definition).toBe(avatars);
	});

	test('gives the same bucket back at every read', async () => {
		const mongo = await bucketMongo();
		expect(mongo.db.avatars).toBe(mongo.db.avatars);
		expect(mongo.db.uploads).not.toBe(mongo.db.avatars as never);
	});

	test('passes bucketOptions to every bucket', async () => {
		const mongo = track(
			await openMongo(
				defineMongo({
					uri: server.uri,
					collections,
					buckets,
					bucketOptions: { hash: false },
				}),
			),
		);
		const file = await mongo.db.uploads.put(bytes(10));
		expect(file.sha256).toBeUndefined();
		// Without the option, the bucket hashes: the option is what changed it.
		const plain = await bucketMongo();
		expect((await plain.db.uploads.put(bytes(10))).sha256).toBeString();
	});

	test('creates the indexes before the first call when autoSync is on', async () => {
		const mongo = await bucketMongo({ autoSync: true });
		await mongo.db.avatars.put(bytes(10), {
			metadata: { userId: new ObjectId() },
		});
		expect(await indexNames('avatars.chunks')).toContain('files_id_1_n_1');
	});

	test('creates none when autoSync is off', async () => {
		const mongo = await bucketMongo();
		await mongo.db.uploads.put(bytes(10));
		expect(await indexNames('uploads.chunks')).not.toContain('files_id_1_n_1');
	});
});

describe('a bucket in a session', () => {
	test('a derived Mongo carries its session to the bucket', async () => {
		const mongo = await bucketMongo();
		const session = server.client.startSession();
		try {
			const derived = mongo.withSession(session);
			expect(derived.db.avatars.session).toBe(session);
			expect(mongo.db.avatars.session).toBeUndefined();
			expect(derived.db.avatars).not.toBe(mongo.db.avatars);
			// And the actor a Mongo stamps does not reach a bucket, which has none.
			expect(mongo.as(new ObjectId()).db.avatars.session).toBeUndefined();
		} finally {
			await session.endSession();
		}
	});

	test('a transaction gives its buckets its session', async () => {
		const mongo = await bucketMongo();
		const seen = await mongo.transaction(async (tx) => ({
			bucket: tx.db.uploads.session,
			mongo: tx.session,
		}));
		expect(seen.bucket).toBeDefined();
		expect(seen.bucket).toBe(seen.mongo);
	});

	test('a transaction that throws leaves no file', async () => {
		const mongo = await bucketMongo();
		const failed = await rejection(
			mongo.transaction(async (tx) => {
				await tx.db.users.create({ email: 'ada@example.com' });
				await tx.db.uploads.put(bytes(600_000));
				throw new Error('rolled back');
			}),
		);
		expect(failed).toHaveProperty('message', 'rolled back');
		expect(await count('uploads.files')).toBe(0);
		expect(await count('uploads.chunks')).toBe(0);
		expect(await count('users')).toBe(0);
	});

	test('a transaction that commits leaves the file beside the document', async () => {
		const mongo = await bucketMongo();
		const { user, file } = await mongo.transaction(async (tx) => {
			const user = await tx.db.users.create({ email: 'ada@example.com' });
			const file = await tx.db.avatars.put(bytes(600_000), {
				metadata: { userId: user._id },
			});
			return { user, file };
		});
		expect(await count('users')).toBe(1);
		const stored = await mongo.db.avatars.get(file.id);
		expect(stored.metadata.userId.equals(user._id)).toBe(true);
		expect(await stored.bytes()).toEqual(bytes(600_000));
		// 600 000 bytes are three chunks of 255 KiB: every one committed.
		expect(await count('avatars.chunks')).toBe(3);
	});
});

describe('autoSync and a transaction', () => {
	/** A transaction writing a document and then a file, counting its runs. */
	const attemptsOf = async (mongo: Awaited<ReturnType<typeof bucketMongo>>) => {
		let attempts = 0;
		await mongo.transaction(async (tx) => {
			attempts += 1;
			await tx.db.users.create({ email: `ada${attempts}@example.com` });
			await tx.db.uploads.put(bytes(10));
		});
		return attempts;
	};

	test('the first upload of a bucket makes the driver run the body twice', async () => {
		// Measured on mongod 8.2.6: autoSync creates `uploads.chunks` outside
		// the session, after the transaction's snapshot, so `commitTransaction`
		// fails with 112 — "Collection namespace '….uploads.chunks' is already
		// in use" — and the driver runs the body again. A source that can be
		// read once is spent by then; this one is bytes, read afresh.
		const mongo = await bucketMongo({ autoSync: true });
		expect(await attemptsOf(mongo)).toBe(2);
		expect(await count('uploads.files')).toBe(1);
		expect(await count('users')).toBe(1);
	});

	test('a stream the first run spent is refused, and nothing commits', async () => {
		// The second run used to read the stream as empty and commit a file
		// of 0 bytes beside the user: `@softistx/mongo/gridfs` refuses it now.
		const mongo = await bucketMongo({ autoSync: true });
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(bytes(10));
				controller.close();
			},
		});
		let attempts = 0;
		const failed = await rejection(
			mongo.transaction(async (tx) => {
				attempts += 1;
				await tx.db.users.create({ email: 'ada@example.com' });
				await tx.db.uploads.put(stream);
			}),
		);
		expect(attempts).toBe(2);
		expect(failed).toBeInstanceOf(TypeError);
		expect((failed as Error).message).toStartWith(
			'put on "uploads": this stream was already read',
		);
		expect(await count('uploads.files')).toBe(0);
		expect(await count('users')).toBe(0);
	});

	test('runs it once when syncBuckets ran first', async () => {
		const mongo = await bucketMongo({ autoSync: true });
		await mongo.syncBuckets();
		expect(await attemptsOf(mongo)).toBe(1);
	});
});

describe('syncBuckets', () => {
	test('creates the four indexes, and a second run creates none', async () => {
		const mongo = await bucketMongo();
		const first = await mongo.syncBuckets();
		expect(Object.keys(first)).toEqual(['default']);
		expect(Object.keys(first.default)).toEqual(['avatars', 'uploads']);
		const created = first.default.avatars.flatMap((report) => report.created);
		expect(created.sort()).toEqual([
			'filename_1_uploadDate_1',
			'files_id_1_n_1',
			'nxgt_sha256',
			'nxgt_uploadDate_id',
		]);
		expect(await indexNames('uploads.chunks')).toContain('files_id_1_n_1');

		const second = await mongo.syncBuckets();
		for (const reports of Object.values(second.default)) {
			expect(reports.flatMap((report) => report.created)).toEqual([]);
			expect(reports.flatMap((report) => report.existing)).toHaveLength(4);
		}
	});

	test('runs outside the session of the Mongo it is called on', async () => {
		// Inside the transaction's session mongod would refuse `createIndexes`
		// — the bucket's own `syncIndexes` is refused there — so this passing
		// is what says the Mongo's session was left out.
		const mongo = await bucketMongo();
		const reports = await mongo.transaction((tx) => tx.syncBuckets());
		expect(reports.default.uploads.flatMap((one) => one.created)).toHaveLength(
			4,
		);
		expect(await indexNames('uploads.chunks')).toContain('files_id_1_n_1');
	});

	test('is not what `sync` does', async () => {
		const mongo = await bucketMongo();
		await mongo.sync();
		expect(await indexNames('avatars.chunks')).toEqual([]);
	});

	test('reports every database, one with no bucket as empty', async () => {
		const mongo = track(
			await openMongo(
				defineMongo({
					databases: {
						main: { uri: server.uri, collections, buckets },
						analytics: {
							uri: server.uri,
							database: 'wiring-buckets-analytics',
							collections: { events },
						},
					},
				}),
			),
		);
		const reports = await mongo.syncBuckets();
		expect(Object.keys(reports)).toEqual(['main', 'analytics']);
		expect(reports.analytics).toEqual({});
		expect(Object.keys(reports.main)).toEqual(['avatars', 'uploads']);
	});
});

describe('openMongo', () => {
	test('refuses a bucket under a key the driver`s Db answers to', async () => {
		const failed = await rejection(
			openMongo(
				defineMongo({
					uri: server.uri,
					collections,
					buckets: { watch: defineBucket({ name: 'watch' }) },
				} as never),
			),
		);
		expect(failed).toBeInstanceOf(WiringError);
		expect(failed).toHaveProperty('code', 'COLLISION');
		expect(failed).toHaveProperty('key', 'watch');
		expect(failed).toHaveProperty(
			'message',
			expect.stringContaining('wires a bucket under "watch"'),
		);
	});
});
