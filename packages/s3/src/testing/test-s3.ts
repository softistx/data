import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { isWholeMs } from '../bucket/operations/deadline';
import { shapeOf } from '../bucket/shape';
import { S3Error } from '../errors/s3-error';
import { freePorts, releasePorts } from './ports';
import {
	createBucketOn,
	type DeadlineOptions,
	emptyBucket,
	type ServerAddress,
} from './ready';
import { reapOnExit } from './reaper';
import { type SeaweedfsOptions, seaweedfsBinary } from './seaweedfs';
import {
	ACCESS_KEY_ID,
	identities,
	SECRET_ACCESS_KEY,
	socketsOf,
	spawnWeed,
} from './weed';

export interface TestS3Options extends SeaweedfsOptions {
	/**
	 * How long a server has to take its first write, in whole milliseconds, 1
	 * or more. Default 90 000. Past it the attempt fails with `S3Error`
	 * `TIMEOUT`.
	 */
	startTimeoutMs?: number | undefined;
	/**
	 * How many servers to try, a whole number, 1 or more. Default 1. A server
	 * that does not start is stopped, and the next one is new, on newly picked
	 * ports; the last one's failure is thrown.
	 */
	attempts?: number | undefined;
}

export interface TestS3 {
	endpoint: string;
	accessKeyId: string;
	secretAccessKey: string;
	region: string;
	/** Options ready for `bindBucket`, pointing at this server. */
	options: ServerAddress;
	/**
	 * Creates `name` and resolves once it takes writes. With `timeoutMs` a
	 * server that is not ready in time fails with `S3Error` `TIMEOUT`; without
	 * it the wait is 90 s.
	 */
	createBucket(name: string, options?: DeadlineOptions): Promise<void>;
	/**
	 * Empties a bucket, so each test starts from nothing. With `timeoutMs`, a
	 * list or delete round that gets no answer in time fails with `S3Error`
	 * `TIMEOUT`, instead of hanging until the test runner's hook timeout.
	 */
	reset(bucket: string, options?: DeadlineOptions): Promise<void>;
	/** Kills the server and removes its files. Calling it again does nothing. */
	stop(): Promise<void>;
}

/**
 * A real S3 API for a suite: SeaweedFS's own gateway, started by
 * `weed server -s3` on free ports, with no Docker. The first run downloads
 * the binary into the cache.
 *
 * A server nobody stops does not keep the process alive, and is killed when
 * the process exits or receives SIGINT or SIGTERM.
 *
 * A server can stay stuck while a new one starts at once: `attempts` with a
 * shorter `startTimeoutMs` gets past it. A missing binary is not retried.
 */
export async function startTestS3(
	options: TestS3Options = {},
): Promise<TestS3> {
	const startTimeoutMs = atLeastOne(
		options.startTimeoutMs,
		90_000,
		'startTimeoutMs is a whole number of milliseconds',
	);
	const attempts = atLeastOne(
		options.attempts,
		1,
		'attempts is a whole number',
	);
	const binary = await seaweedfsBinary(options);
	for (let attempt = 1; ; attempt++) {
		try {
			return await startServer(binary, startTimeoutMs);
		} catch (error) {
			if (attempt >= attempts) throw error;
		}
	}
}

/** A numeric option of `startTestS3`, or its default; `WRONG_OPTION` else. */
function atLeastOne(value: unknown, fallback: number, rule: string): number {
	if (value === undefined) return fallback;
	// The same check as a `timeoutMs`: a safe integer, 1 or more.
	if (!isWholeMs(value)) {
		throw new S3Error(
			'WRONG_OPTION',
			'health',
			`${rule}, 1 or more; got ${shapeOf(value)} (startTestS3)`,
		);
	}
	return value;
}

/** One server, ready to write to, or nothing left of it and the failure. */
async function startServer(
	binary: string,
	startTimeoutMs: number,
): Promise<TestS3> {
	const dir = await mkdtemp(join(tmpdir(), 'nxgt-s3-'));
	const ports = await freePorts();

	const logPath = join(dir, 'weed.log');
	let child: Subprocess;
	try {
		// `weed` refuses to start when `-dir` is not there — it does not create
		// it, and says so only on stderr, which is why that is captured below.
		const data = join(dir, 'data');
		await mkdir(data, { recursive: true });
		const config = join(dir, 's3.json');
		await Bun.write(config, identities());

		// Its log goes to a file, not a pipe: SeaweedFS is chatty enough to fill
		// the 64 KB pipe buffer in well under a minute, and a pipe nobody drains
		// blocks the process that writes to it — measured, that is a server that
		// starts, serves briefly and then hangs.
		child = spawnWeed(binary, data, dir, config, ports, Bun.file(logPath));
	} catch (error) {
		releasePorts(ports);
		await rm(dir, { recursive: true, force: true });
		throw error;
	}
	const stop = makeStop(child, dir, ports);

	const address: ServerAddress = {
		endpoint: `http://127.0.0.1:${ports[0]}`,
		accessKeyId: ACCESS_KEY_ID,
		secretAccessKey: SECRET_ACCESS_KEY,
		region: 'us-east-1',
		virtualHostedStyle: false,
	};
	const server = { logPath, exited: child.exited };

	try {
		await createBucketOn(address, 'health', server, {
			timeoutMs: startTimeoutMs,
		});
	} catch (error) {
		await stop();
		throw error;
	}

	return {
		endpoint: address.endpoint,
		accessKeyId: ACCESS_KEY_ID,
		secretAccessKey: SECRET_ACCESS_KEY,
		region: address.region,
		options: address,
		createBucket: (name, options) =>
			createBucketOn(address, name, server, options),
		reset: (bucket, options) => emptyBucket(address, bucket, options),
		stop,
	};
}

/** `stop()`: kills the server, removes its files, and is safe to repeat. */
function makeStop(
	child: Subprocess,
	dir: string,
	ports: number[],
): () => Promise<void> {
	const unreap = reapOnExit(child, [dir, ...socketsOf(ports)]);
	let stopped: Promise<void> | undefined;
	return () => {
		stopped ??= (async () => {
			unreap();
			// `SIGKILL`, not the default `SIGTERM`. Measured on SeaweedFS 4.47:
			// `weed server` takes **20 s** to exit on either SIGTERM or SIGINT —
			// 20078 / 20024 ms and 20015 / 20102 ms over two runs each — and
			// **11 ms** on SIGKILL. That is a fixed shutdown grace period, not a
			// flush: the directory it writes into is removed on the next line.
			child.kill('SIGKILL');
			await child.exited;
			await rm(dir, { recursive: true, force: true });
			// `weed` leaves a unix socket per port it bound; a long-lived CI
			// runner would otherwise collect them.
			await Promise.all(
				socketsOf(ports).map((socket) => rm(socket, { force: true })),
			);
		})().finally(() => releasePorts(ports));
		return stopped;
	};
}
