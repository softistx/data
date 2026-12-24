import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { S3Target } from '../s3-request';
import { checkS3Bucket } from './check-s3-bucket';

/**
 * The same check against MinIO, which enforces rights and locks. Docker is
 * needed, so it runs only when asked:
 * `BACKUP_MINIO_IMAGE=<an image holding minio and mc> bun test minio.spec`.
 */
const IMAGE = process.env['BACKUP_MINIO_IMAGE'];
const ROOT = { user: 'root-user', password: 'root-password' };
const WRITER = { user: 'writer-user', password: 'writer-password' };

/** What a backup host holds: no version delete, no bucket setting. */
const POLICY = JSON.stringify({
	Version: '2012-10-17',
	Statement: [
		{
			Effect: 'Allow',
			Action: [
				's3:PutObject',
				's3:GetObject',
				's3:DeleteObject',
				's3:ListBucket',
			],
			Resource: ['arn:aws:s3:::*'],
		},
		{
			Effect: 'Deny',
			Action: ['s3:DeleteObjectVersion'],
			Resource: ['arn:aws:s3:::*'],
		},
	],
});

const docker = (args: string[], stdin?: string): string => {
	const run = Bun.spawnSync(['docker', ...args], {
		...(stdin ? { stdin: new TextEncoder().encode(stdin) } : {}),
		timeout: 60_000,
	});
	if (run.exitCode !== 0) throw new Error(`docker ${args[0]} failed`);
	return run.stdout.toString().trim();
};

describe.skipIf(!IMAGE)('checkS3Bucket on MinIO', () => {
	let container = '';
	let endpoint = '';

	const targetOf = (bucket: string, who = ROOT): S3Target => ({
		endpoint,
		bucket,
		accessKeyId: who.user,
		secretAccessKey: who.password,
	});

	const mc = (...args: string[]) => docker(['exec', container, 'mc', ...args]);

	beforeAll(async () => {
		container = docker([
			'run',
			'--detach',
			'--publish=127.0.0.1::9000',
			`--env=MINIO_ROOT_USER=${ROOT.user}`,
			`--env=MINIO_ROOT_PASSWORD=${ROOT.password}`,
			IMAGE as string,
			'server',
			'/data',
		]);
		endpoint = `http://${docker(['port', container, '9000/tcp']).split('\n')[0]}`;
		let ready = false;
		for (let tries = 0; tries < 60 && !ready; tries++) {
			ready = await fetch(`${endpoint}/minio/health/ready`)
				.then((answer) => answer.ok)
				.catch(() => false);
			if (!ready) await Bun.sleep(500);
		}
		expect(ready).toBe(true);
		mc(
			'alias',
			'set',
			'local',
			'http://127.0.0.1:9000',
			ROOT.user,
			ROOT.password,
		);
		mc('mb', 'local/plain');
		mc('mb', 'local/versioned');
		mc('version', 'enable', 'local/versioned');
		mc('mb', '--with-lock', 'local/locked');
		mc('retention', 'set', '--default', 'COMPLIANCE', '1d', 'local/locked');
		docker(
			['exec', '--interactive', container, 'sh', '-c', 'cat > /tmp/p.json'],
			POLICY,
		);
		mc('admin', 'user', 'add', 'local', WRITER.user, WRITER.password);
		mc('admin', 'policy', 'create', 'local', 'backup-host', '/tmp/p.json');
		mc(
			'admin',
			'policy',
			'attach',
			'local',
			'backup-host',
			'--user',
			WRITER.user,
		);
	}, 120_000);
	afterAll(() => {
		if (container) docker(['rm', '--force', '--volumes', container]);
	}, 60_000);

	const working = {
		write: 'ok',
		read: 'ok',
		list: 'ok',
		remove: 'ok',
	} as const;
	const compliance = {
		state: 'on',
		mode: 'compliance',
		duration: { unit: 'days', count: 1 },
	} as const;

	test.each([
		['plain', 'off', { state: 'off' }, 'not-tried'],
		['versioned', 'on', { state: 'off' }, 'allowed'],
		['locked', 'on', compliance, 'locked'],
	] as const)(
		'%s: versioning %s',
		async (bucket, versioning, retention, deleteVersion) => {
			expect(await checkS3Bucket(targetOf(bucket))).toEqual({
				status: 'checked',
				...working,
				versioning,
				retention,
				deleteVersion,
			});
		},
	);

	test.each(['versioned', 'locked'])(
		'%s: credentials with no version delete are denied it',
		async (bucket) => {
			expect(await checkS3Bucket(targetOf(bucket, WRITER))).toEqual({
				status: 'checked',
				...working,
				versioning: 'not-allowed',
				retention: { state: 'not-allowed' },
				deleteVersion: 'denied',
			});
		},
	);

	test.each([
		['an unknown access key', { accessKeyId: 'nobody' }],
		['a wrong secret', { secretAccessKey: 'wrong-password' }],
	])('%s is a wrong key', async (_, wrong) => {
		expect(await checkS3Bucket({ ...targetOf('plain'), ...wrong })).toEqual({
			status: 'wrong-key',
		});
	});

	test('a missing bucket is told apart', async () => {
		expect(await checkS3Bucket(targetOf('absent'))).toEqual({
			status: 'no-bucket',
		});
	});
});
