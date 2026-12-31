import { describe, expect, test } from 'bun:test';
import { filterList } from './list';

const LIST = [
	';',
	'; Archive created',
	'3; 3079 16385 EXTENSION - postgis ',
	'4; 0 0 COMMENT - EXTENSION postgis ',
	'5; 3079 16390 EXTENSION - pg_trgm ',
	'6; 2615 16386 SCHEMA - we postgres',
	'7; 2615 16387 SCHEMA - we ird postgres',
	'8; 0 0 COMMENT - SCHEMA public postgres',
	'200; 1259 16400 TABLE public extension postgres',
].join('\n');

describe('filterList', () => {
	test('drops extension comments and what the target already has', () => {
		const kept = filterList(LIST, {
			extensions: ['postgis'],
			schemas: ['we ird'],
			allSchemas: ['we', 'we ird', 'public'],
		});
		expect(kept.split('\n')).toEqual([
			';',
			'; Archive created',
			'5; 3079 16390 EXTENSION - pg_trgm ',
			'6; 2615 16386 SCHEMA - we postgres',
			'8; 0 0 COMMENT - SCHEMA public postgres',
			'200; 1259 16400 TABLE public extension postgres',
		]);
	});
});
