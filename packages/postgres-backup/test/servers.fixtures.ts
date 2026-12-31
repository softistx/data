import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	type BackupSource,
	bindBackup,
	defineBackup,
	localRepository,
	type RestoreTarget,
} from '@softistx/backup';
import { generateIdentity, identityToRecipient } from 'age-encryption';

/** A backup repository in a temporary folder, and the key that opens it. */
export async function repository() {
	const folder = await mkdtemp(join(tmpdir(), 'pgbackup-repo-'));
	const identity = await generateIdentity();
	const backups = bindBackup(defineBackup({ name: 'pg' }), {
		repositories: [localRepository({ path: folder })],
		recipients: [await identityToRecipient(identity)],
		tmpDir: tmpdir(),
	});
	return {
		folder,
		backups,
		create: (source: BackupSource, signal?: AbortSignal) =>
			backups.create(source, signal ? { signal } : {}),
		restore: (id: string, target: RestoreTarget, signal?: AbortSignal) =>
			backups.restore(id, target, {
				identities: [identity],
				...(signal ? { signal } : {}),
			}),
		remove: () => rm(folder, { recursive: true, force: true }),
	};
}

/** Every kind of object a restore has to bring back. */
export const SCHEMA = `
CREATE EXTENSION pg_trgm;
CREATE SCHEMA "Sales ""odd"" é";
CREATE TYPE mood AS ENUM ('sad', 'happy');
CREATE SEQUENCE ticket START 100;
CREATE TABLE customer (
	id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	number bigserial,
	name text NOT NULL,
	upper text GENERATED ALWAYS AS (upper(name)) STORED,
	mood mood
);
CREATE INDEX ON customer USING gin (name gin_trgm_ops);
CREATE TABLE "Sales ""odd"" é"."Order Line" (
	id int PRIMARY KEY DEFAULT nextval('ticket'),
	customer int NOT NULL REFERENCES customer (id),
	photo oid,
	body bytea
);
CREATE TABLE event (at date NOT NULL, note text) PARTITION BY RANGE (at);
CREATE TABLE event_2025 PARTITION OF event FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE event_2026 PARTITION OF event FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
CREATE VIEW happy AS SELECT id, name FROM customer WHERE mood = 'happy';
CREATE MATERIALIZED VIEW moods AS SELECT mood, count(*) AS n FROM customer GROUP BY mood;
CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.name := btrim(NEW.name); RETURN NEW; END $$;
CREATE TRIGGER touched BEFORE INSERT OR UPDATE ON customer FOR EACH ROW EXECUTE FUNCTION touch();
ALTER TABLE customer ENABLE ROW LEVEL SECURITY;
CREATE POLICY everyone ON customer USING (true);
COMMENT ON TABLE customer IS 'who buys';
INSERT INTO customer (name, mood)
	SELECT 'customer ' || n, (ARRAY['sad','happy']::mood[])[1 + n % 2] FROM generate_series(1, 500) n;
INSERT INTO "Sales ""odd"" é"."Order Line" (customer, photo, body)
	SELECT n, CASE WHEN n <= 3 THEN lo_from_bytea(0, decode(repeat(md5(n::text), 100), 'hex')) END,
		decode(md5(n::text), 'hex')
	FROM generate_series(1, 200) n;
INSERT INTO event VALUES ('2025-03-01', 'a'), ('2026-03-01', 'b');
REFRESH MATERIALIZED VIEW moods;
`;
