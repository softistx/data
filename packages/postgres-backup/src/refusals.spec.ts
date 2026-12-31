import { describe, expect, test } from 'bun:test';
import { rejection } from '../test/rejection';
import { quoteLiteral, quoteName } from './connection/quote';
import { parseManifest } from './format/manifest';
import { postgresSource, postgresTarget } from './index';
import { createStatement } from './target/create';

const connection = { host: 'h', user: 'u', password: 'p', database: 'd' };

const manifest = JSON.stringify({
	format: 1,
	major: 17,
	version: '17.0',
	locale: { encoding: 'UTF8', collate: 'C', ctype: 'C', provider: 'libc' },
	extensions: [],
	schemas: ['public'],
	tables: [],
	largeObjects: 0,
	policyRoles: [],
	eventTriggers: 0,
	notKept: [],
});

const empty = () => new ReadableStream<Uint8Array>({ start: (c) => c.close() });

describe('wiring', () => {
	test('a connection that is not whole is refused, without its values', () => {
		expect(() =>
			postgresSource({ connection: { ...connection, host: '' } }),
		).toThrow('connection.host');
		expect(() =>
			postgresSource({ connection: { ...connection, host: '/run/pg' } }),
		).toThrow('socket');
		expect(() =>
			postgresTarget({ connection: { ...connection, port: 0 } }),
		).toThrow('port');
		expect(() =>
			postgresTarget({
				connection: { ...connection, tls: { ca: 'relative' } },
			}),
		).toThrow('tls');
		expect(() => postgresTarget({ connection, tmpDir: 'here' })).toThrow(
			'tmpDir',
		);
	});
});

describe('order', () => {
	test('an entry out of order is refused', async () => {
		const target = postgresTarget({ connection });
		expect(await rejection(target.write('data', empty()))).toMatchObject({
			code: 'MALFORMED',
		});
	});

	test('verify before every entry arrived is INCOMPLETE', async () => {
		expect(
			await rejection(postgresTarget({ connection }).verify()),
		).toMatchObject({ code: 'INCOMPLETE' });
	});
});

describe('the database entry', () => {
	test('reads what was written', () => {
		expect(parseManifest(manifest).major).toBe(17);
	});

	test('refuses anything else', () => {
		for (const text of [
			'',
			'{}',
			'null',
			manifest.replace('"format":1', '"format":2'),
		]) {
			expect(() => parseManifest(text)).toThrow('this version wrote');
		}
	});
});

describe('quoting', () => {
	test('any name stays one name', () => {
		expect(quoteName('a"b\ny')).toBe('"a""b\ny"');
		expect(quoteLiteral("a'\\")).toBe("E'a''\\\\'");
	});

	test('a database is created with the backed-up locale', () => {
		expect(
			createStatement('d"b', {
				encoding: 'UTF8',
				collate: 'C',
				ctype: 'C',
				provider: 'icu',
				locale: 'und',
			}),
		).toBe(
			`CREATE DATABASE "d""b" TEMPLATE template0 ENCODING E'UTF8' LC_COLLATE E'C' LC_CTYPE E'C' LOCALE_PROVIDER icu ICU_LOCALE E'und'`,
		);
	});
});
