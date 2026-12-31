/**
 * Runs the specs that need real servers: PostgreSQL 15 to 19 in a throwaway
 * Linux container, with Docker on the host. Build the workspace first: the
 * container reads this repository, read-only.
 *
 *     bun run test:servers [spec name filter…]
 */
import { resolve } from 'node:path';
import { $ } from 'bun';

const IMAGE = 'pgbackup-test:local';
const repository = resolve(import.meta.dir, '../../..');
const name = `pgbackup-specs-${process.pid}`;
const filters = process.argv.slice(2);
const specs = filters.length > 0 ? filters : ['.pg.spec'];

await $`docker build -q -t ${IMAGE} ${import.meta.dir}`;
const run =
	await $`docker run --rm --name ${name} --user postgres -e POSTGRES_BACKUP_SERVERS=1 -v ${repository}:/repo:ro -w /repo/packages/postgres-backup ${IMAGE} bun test ${specs}`.nothrow();
process.exit(run.exitCode);
