/**
 * Throwaway PostgreSQL servers inside the test container, one per major, with
 * TLS from a CA made here. Run as the `postgres` user; nothing here is for a
 * machine that holds data.
 */
import { $ } from 'bun';

export const ADMIN_PASSWORD = 'admin-password';
export const ROOT = '/tmp/pgbackup';
export const CA = `${ROOT}/ca.crt`;

const bin = (major: number) => `/usr/lib/postgresql/${major}/bin`;
export const portOf = (major: number) => 5400 + major;

async function certificates(): Promise<void> {
	if (await Bun.file(CA).exists()) return;
	await $`mkdir -p ${ROOT}`;
	await Bun.write(`${ROOT}/ext`, 'subjectAltName=DNS:localhost\n');
	await $`openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=pgbackup-ca -keyout ${ROOT}/ca.key -out ${CA}`.quiet();
	await $`openssl req -newkey rsa:2048 -nodes -subj /CN=localhost -keyout ${ROOT}/server.key -out ${ROOT}/server.csr`.quiet();
	await $`openssl x509 -req -in ${ROOT}/server.csr -CA ${CA} -CAkey ${ROOT}/ca.key -CAcreateserial -days 2 -extfile ${ROOT}/ext -out ${ROOT}/server.crt`.quiet();
	await $`chmod 600 ${ROOT}/server.key`;
}

const started = new Set<number>();

/** The server of `major`, started once. */
export async function startServer(major: number): Promise<number> {
	const port = portOf(major);
	if (started.has(major)) return port;
	await certificates();
	const data = `${ROOT}/${major}`;
	const running = await $`${bin(major)}/pg_ctl -D ${data} status`
		.quiet()
		.nothrow();
	if (running.exitCode !== 0) {
		await Bun.write(`${ROOT}/pw`, ADMIN_PASSWORD);
		await $`${bin(major)}/initdb -D ${data} -U postgres -E UTF8 --locale=C.UTF-8 --auth=scram-sha-256 --pwfile=${ROOT}/pw`.quiet();
		const settings = [
			`-p ${port}`,
			`-k ${ROOT}`,
			'-c listen_addresses=localhost',
			'-c fsync=off',
			'-c ssl=on',
			`-c ssl_cert_file=${ROOT}/server.crt`,
			`-c ssl_key_file=${ROOT}/server.key`,
		].join(' ');
		await $`${bin(major)}/pg_ctl -D ${data} -l ${data}.log -o ${settings} -w start`.quiet();
	}
	started.add(major);
	return port;
}

/** Runs SQL as the superuser with `psql`, for fixtures only. */
export async function psql(
	major: number,
	database: string,
	sql: string,
): Promise<string> {
	const result =
		await $`${bin(major)}/psql -X -q -A -t -v ON_ERROR_STOP=1 -h localhost -p ${portOf(major)} -U postgres -d ${database} < ${new Response(sql)}`
			.env({ PGPASSWORD: ADMIN_PASSWORD })
			.quiet()
			.nothrow();
	if (result.exitCode !== 0) throw new Error(result.stderr.toString());
	return result.stdout.toString().trim();
}

export interface Made {
	major: number;
	database: string;
}

export const connectionOf = (
	major: number,
	database: string,
	user = 'postgres',
	password = ADMIN_PASSWORD,
) => ({
	host: 'localhost',
	port: portOf(major),
	user,
	password,
	database,
	tls: { ca: CA },
});

/** A role that may log in, with `extra` as its attributes; made once. */
export async function role(
	major: number,
	name: string,
	extra = '',
): Promise<{ user: string; password: string }> {
	await psql(
		major,
		'postgres',
		`DO $$ BEGIN CREATE ROLE ${name} LOGIN PASSWORD '${name}-pw' ${extra};
		EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
	);
	return { user: name, password: `${name}-pw` };
}

/** The limited account the docs describe: reads everything, creates databases. */
export async function limited(major: number) {
	const account = await role(major, 'backup_limited', 'CREATEDB BYPASSRLS');
	await psql(major, 'postgres', `GRANT pg_read_all_data TO ${account.user}`);
	return account;
}

/** Before 19 `pg_read_all_data` does not read large objects: grant each. */
export const grantLargeObjects = (
	major: number,
	database: string,
	to: string,
) =>
	psql(
		major,
		database,
		`DO $$ DECLARE l oid; BEGIN FOR l IN SELECT oid FROM pg_largeobject_metadata LOOP
		EXECUTE format('GRANT SELECT ON LARGE OBJECT %s TO ${to}', l); END LOOP; END $$`,
	);

export const createDatabase = (major: number, name: string, extra = '') =>
	psql(major, 'postgres', `CREATE DATABASE "${name}" ${extra}`);

/** The whole database as plain SQL, without what a restore does not keep. */
export async function plainDump(
	major: number,
	database: string,
): Promise<string> {
	const text =
		await $`${bin(major)}/pg_dump -h localhost -p ${portOf(major)} -U postgres --no-owner --no-acl ${database}`
			.env({ PGPASSWORD: ADMIN_PASSWORD })
			.text();
	return text
		.split('\n')
		.filter(
			(line) =>
				!/^(\\(un)?restrict |--|SET |SELECT pg_catalog\.set_config)/.test(
					line,
				) && line !== '',
		)
		.join('\n');
}
