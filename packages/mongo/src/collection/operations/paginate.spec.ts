import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from 'bun:test';
import { rejection, rejectionMessage } from '../../../test/rejection';
import { posts, users } from '../../../test/schema';
import { startMongo, type TestServer } from '../../../test/server';
import { InvalidCursorError } from '../../errors/data-error';
import { encodeCursor } from '../../pagination/cursor';
import { getCollection } from '../get-collection';

let t: TestServer;

beforeAll(async () => {
	t = await startMongo();
}, 120_000);
beforeEach(() => t.reset());
afterAll(() => t?.stop());

/** 25 posts: titles p01…p25, ranks 0…4 with ties. */
async function seedPosts() {
	const collection = getCollection(t.db, posts);
	await collection.sync();
	await collection.createMany(
		Array.from({ length: 25 }, (_, i) => ({
			title: `p${String(i + 1).padStart(2, '0')}`,
			rank: i % 5,
		})),
	);
	return collection;
}

async function walk(
	next: (
		after: string | null,
	) => Promise<{ items: { title: string }[]; nextCursor: string | null }>,
) {
	const pages: string[][] = [];
	let after: string | null = null;
	do {
		const page = await next(after);
		pages.push(page.items.map((post) => post.title));
		after = page.nextCursor;
	} while (after);
	return pages;
}

describe('paginate', () => {
	test('returns a page, the total and the page count', async () => {
		const collection = await seedPosts();
		const page = await collection.paginate({
			page: 2,
			pageSize: 10,
			sort: { title: 1 },
		});
		expect(page.items[0]?.title).toBe('p11');
		expect(page.items).toHaveLength(10);
		expect(page).toMatchObject({
			total: 25,
			page: 2,
			pageSize: 10,
			pageCount: 3,
		});
	});

	test('the last page is partial, and past it is empty', async () => {
		const collection = await seedPosts();
		expect(
			(await collection.paginate({ page: 3, pageSize: 10 })).items,
		).toHaveLength(5);
		const past = await collection.paginate({ page: 4, pageSize: 10 });
		expect(past.items).toEqual([]);
		expect(past.total).toBe(25);
	});

	test('filters, sorts, and lowers a pageSize over maxPageSize', async () => {
		await seedPosts();
		const collection = getCollection(t.db, posts);
		const page = await collection.paginate({
			filter: { rank: 0 },
			sort: { title: -1 },
			pageSize: 2,
		});
		expect(page.items.map((post) => post.title)).toEqual(['p21', 'p16']);
		expect(page.total).toBe(5);
		expect(page.pageCount).toBe(3);

		const small = getCollection(t.db, posts, { maxPageSize: 7 });
		expect((await small.paginate({ pageSize: 50 })).pageSize).toBe(7);
	});

	test('an empty collection has no pages', async () => {
		const collection = getCollection(t.db, posts);
		await collection.sync();
		expect(await collection.paginate()).toEqual({
			items: [],
			total: 0,
			page: 1,
			pageSize: 20,
			pageCount: 0,
		});
	});

	test('refuses a page that is not a positive integer', async () => {
		const collection = getCollection(t.db, posts);
		expect(await rejection(collection.paginate({ page: 0 }))).toBeInstanceOf(
			RangeError,
		);
	});
});

describe('paginateByCursor', () => {
	test('walks _id, without repeats or gaps', async () => {
		const collection = await seedPosts();
		const pages = await walk((after) =>
			collection.paginateByCursor({ after, limit: 10 }),
		);
		expect(pages.map((page) => page.length)).toEqual([10, 10, 5]);
		expect(new Set(pages.flat()).size).toBe(25);
	});

	test('the last page has no cursor, even when it is full', async () => {
		const collection = await seedPosts();
		const pages = await walk((after) =>
			collection.paginateByCursor({ after, limit: 5 }),
		);
		expect(pages).toHaveLength(5);
	});

	test('walks a field with ties, broken by _id, both ways', async () => {
		const collection = await seedPosts();
		const up = (
			await walk((after) =>
				collection.paginateByCursor({ after, limit: 4, orderBy: 'rank' }),
			)
		).flat();
		expect(up).toHaveLength(25);
		expect(new Set(up).size).toBe(25);

		const down = (
			await walk((after) =>
				collection.paginateByCursor({
					after,
					limit: 4,
					orderBy: 'rank',
					direction: 'desc',
				}),
			)
		).flat();
		expect(down).toEqual([...up].reverse());
	});

	test('filters, and lowers a limit over maxPageSize', async () => {
		await seedPosts();
		const collection = getCollection(t.db, posts);
		const pages = await walk((after) =>
			collection.paginateByCursor({ after, limit: 2, filter: { rank: 0 } }),
		);
		expect(pages.flat()).toEqual(['p01', 'p06', 'p11', 'p16', 'p21']);

		const small = getCollection(t.db, posts, { maxPageSize: 3 });
		const page = await small.paginateByCursor({ limit: 50 });
		expect(page.items).toHaveLength(3);
		expect(page.nextCursor).not.toBeNull();
	});

	test('leaves soft-deleted documents out, unless withDeleted', async () => {
		const collection = getCollection(t.db, users);
		await collection.sync();
		const people = await collection.createMany(
			Array.from({ length: 4 }, (_, i) => ({ email: `u${i}@example.com` })),
		);
		await collection.delete(people[1]?._id as never);
		expect(
			(await collection.paginateByCursor({ limit: 10 })).items,
		).toHaveLength(3);
		expect(
			(await collection.paginateByCursor({ limit: 10, withDeleted: true }))
				.items,
		).toHaveLength(4);
	});

	test('pages along a date: its cursor keeps the Date', async () => {
		const collection = getCollection(t.db, users);
		await collection.sync();
		const base = Date.parse('2026-01-01T00:00:00.000Z');
		await collection.createMany(
			Array.from({ length: 9 }, (_, i) => ({
				email: `u${i}@example.com`,
				// Three documents share each instant, to the millisecond.
				createdAt: new Date(base + Math.floor(i / 3)),
			})),
		);
		const emails: string[] = [];
		let after: string | null = null;
		do {
			const page = await collection.paginateByCursor({
				after,
				limit: 2,
				orderBy: 'createdAt',
				direction: 'desc',
			});
			emails.push(...page.items.map((user) => user.email));
			after = page.nextCursor;
		} while (after);
		expect(emails).toHaveLength(9);
		expect(new Set(emails).size).toBe(9);
	});

	test.each(['asc', 'desc'] as const)(
		'pages %s along a field that is null or missing, nulls where MongoDB sorts them',
		async (direction) => {
			const collection = getCollection(t.db, users);
			await collection.sync();
			await collection.createMany([
				{ email: 'a@example.com', name: 'a' },
				{ email: 'b@example.com', name: 'b' },
				{ email: 'c@example.com' },
				{ email: 'd@example.com', name: null },
				{ email: 'e@example.com' },
				{ email: 'f@example.com', name: 'a' },
			]);
			for (const limit of [1, 2, 3]) {
				const emails: string[] = [];
				let after: string | null = null;
				do {
					const page = await collection.paginateByCursor({
						after,
						limit,
						orderBy: 'name',
						direction,
					});
					emails.push(...page.items.map((user) => user.email));
					after = page.nextCursor;
				} while (after);
				expect(emails).toHaveLength(6);
				expect(new Set(emails).size).toBe(6);
				const names = emails.map(
					(email) =>
						({
							'a@example.com': 'a',
							'f@example.com': 'a',
							'b@example.com': 'b',
						})[email] ?? null,
				);
				const expected = ['a', 'a', 'b'];
				expect(names).toEqual(
					direction === 'asc'
						? [null, null, null, ...expected]
						: [...expected.reverse(), null, null, null],
				);
			}
		},
	);

	test('refuses a forged cursor, or one for another ordering', async () => {
		const collection = await seedPosts();
		const first = await collection.paginateByCursor({ limit: 2 });
		expect(
			await rejection(
				collection.paginateByCursor({
					after: first.nextCursor,
					orderBy: 'rank',
				}),
			),
		).toBeInstanceOf(InvalidCursorError);
		expect(
			await rejection(collection.paginateByCursor({ after: 'garbage' })),
		).toBeInstanceOf(InvalidCursorError);
		const wrong = encodeCursor({ key: '_id:asc', values: [1, 2] });
		// It names the call, the collection and the ordering: every paginated
		// call takes the same `after`, so `expected 1 value(s), got 2` on its
		// own said which listing rejected the cursor, and along which fields,
		// not at all.
		const error = await collection.paginateByCursor({ after: wrong }).then(
			() => undefined,
			(reason: unknown) => reason,
		);
		// The same class as every other refusal of a cursor. It was a bare
		// `DataError` with `code: 'DATABASE'`, so a handler answering 400 on
		// `INVALID_CURSOR` answered 500 to a client who pasted the wrong
		// page's link.
		expect(error).toBeInstanceOf(InvalidCursorError);
		expect(error).toHaveProperty('code', 'INVALID_CURSOR');
		expect(error).toHaveProperty('collection', 'posts');
		expect((error as Error).message).toBe(
			'Invalid cursor in paginateByCursor on "posts": it holds 2 value(s) ' +
				'where the ordering _id:asc needs 1 (_id)',
		);
		expect(
			await rejectionMessage(collection.paginateByCursor({ after: 'garbage' })),
		).toContain(
			'Invalid cursor in paginateByCursor on "posts": it cannot be decoded',
		);
	});

	describe('scope', () => {
		const another =
			'Invalid cursor in paginateByCursor on "posts": it was written for another scope';

		test('refuses a cursor written for another scope', async () => {
			const collection = await seedPosts();
			const first = await collection.paginateByCursor({
				limit: 2,
				scope: 'a',
			});
			const error = await collection
				.paginateByCursor({ after: first.nextCursor, scope: 'b' })
				.then(
					() => undefined,
					(reason: unknown) => reason,
				);
			expect(error).toBeInstanceOf(InvalidCursorError);
			expect(error).toHaveProperty('collection', 'posts');
			expect((error as Error).message).toBe(another);
		});

		test('refuses a scoped cursor without a scope, and the reverse', async () => {
			const collection = await seedPosts();
			const scoped = await collection.paginateByCursor({
				limit: 2,
				scope: 'a',
			});
			const plain = await collection.paginateByCursor({ limit: 2 });
			expect(
				await rejectionMessage(
					collection.paginateByCursor({ after: scoped.nextCursor }),
				),
			).toBe(another);
			expect(
				await rejectionMessage(
					collection.paginateByCursor({ after: plain.nextCursor, scope: 'a' }),
				),
			).toBe(another);
		});

		test('takes the default scope of the collection', async () => {
			const bound = getCollection(t.db, posts, { cursorScope: 'tenant-1' });
			await bound.sync();
			await bound.createMany([
				{ title: 'a', rank: 0 },
				{ title: 'b', rank: 0 },
				{ title: 'c', rank: 0 },
			]);
			const page = await bound.paginateByCursor({ limit: 1 });
			// The same string given by the call is the same cursor.
			expect(
				(await bound.paginateByCursor({ limit: 1, scope: 'tenant-1' }))
					.nextCursor,
			).toBe(page.nextCursor);
			// `scope: undefined` is a call that gave none.
			expect(
				(await bound.paginateByCursor({ limit: 1, scope: undefined }))
					.nextCursor,
			).toBe(page.nextCursor);
			// Another collection, with no default, refuses it, as does another default.
			const plain = getCollection(t.db, posts);
			expect(
				await rejectionMessage(
					plain.paginateByCursor({ after: page.nextCursor }),
				),
			).toBe(another);
			const other = getCollection(t.db, posts, { cursorScope: 'tenant-2' });
			expect(
				await rejectionMessage(
					other.paginateByCursor({ after: page.nextCursor }),
				),
			).toBe(another);
		});

		test('lets the scope of a call outrank the default', async () => {
			const bound = getCollection(t.db, posts, { cursorScope: 'tenant-1' });
			await bound.sync();
			await bound.createMany([
				{ title: 'a', rank: 0 },
				{ title: 'b', rank: 0 },
				{ title: 'c', rank: 0 },
			]);
			const page = await bound.paginateByCursor({ limit: 1, scope: 'archive' });
			const plain = getCollection(t.db, posts);
			const next = await plain.paginateByCursor({
				after: page.nextCursor,
				limit: 1,
				scope: 'archive',
			});
			expect(next.items).toHaveLength(1);
			expect(
				await rejectionMessage(
					bound.paginateByCursor({ after: page.nextCursor }),
				),
			).toBe(another);
		});

		test('refuses a null scope instead of using the default', async () => {
			const bound = getCollection(t.db, posts, { cursorScope: 'tenant-1' });
			expect(
				await rejectionMessage(
					bound.paginateByCursor({ scope: null as never }),
				),
			).toContain('"scope" of "posts" must be a string, not null');
		});

		test('refuses a default scope that is not a string', () => {
			expect(() =>
				getCollection(t.db, posts, { cursorScope: 42 as never }),
			).toThrow(
				'getCollection: cursorScope of "posts" must be a string, not number',
			);
			expect(() =>
				getCollection(t.db, posts, { cursorScope: null as never }),
			).toThrow(
				'getCollection: cursorScope of "posts" must be a string, not null',
			);
		});

		test('pages on with the same scope', async () => {
			const collection = await seedPosts();
			const pages = await walk((after) =>
				collection.paginateByCursor({ after, limit: 10, scope: 'tenant-1' }),
			);
			expect(pages.map((page) => page.length)).toEqual([10, 10, 5]);
			expect(new Set(pages.flat()).size).toBe(25);
		});

		test('the scope shows neither in the cursor nor in a message', async () => {
			const collection = await seedPosts();
			const scope = 'tenant-42';
			const page = await collection.paginateByCursor({ limit: 2, scope });
			const text = Buffer.from(
				page.nextCursor as string,
				'base64url',
			).toString();
			expect(text).not.toContain(scope);
			expect(text).toMatch(/#[0-9a-f]{16}"/);
			const message = await rejectionMessage(
				collection.paginateByCursor({
					after: page.nextCursor,
					scope: 'wrong-scope-7',
				}),
			);
			expect(message).not.toContain(scope);
			expect(message).not.toContain('wrong-scope-7');
		});

		test('an ordering mismatch on a scoped cursor prints only orderings', async () => {
			const collection = await seedPosts();
			const page = await collection.paginateByCursor({ limit: 2, scope: 'a' });
			const message = await rejectionMessage(
				collection.paginateByCursor({
					after: page.nextCursor,
					scope: 'a',
					orderBy: 'rank',
				}),
			);
			expect(message).toBe(
				'Invalid cursor in paginateByCursor on "posts": it was written for ' +
					'the ordering _id:asc, not rank:asc',
			);
		});

		test('a scope that is not a string is a TypeError', async () => {
			const collection = await seedPosts();
			// The types refuse it; this is a caller that reads it off a request.
			const scope = 42 as unknown as string;
			const error = await rejection(collection.paginateByCursor({ scope }));
			expect(error).toBeInstanceOf(TypeError);
			expect((error as Error).message).toBe(
				'paginateByCursor: "scope" of "posts" must be a string, not number',
			);
		});
	});

	test('a `limit` it will not take names the call and the collection', async () => {
		const collection = await seedPosts();
		expect(
			await rejection(collection.paginateByCursor({ limit: 0 })),
		).toBeInstanceOf(RangeError);
		expect(
			await rejectionMessage(collection.paginateByCursor({ limit: 0 })),
		).toContain(
			'paginateByCursor on "posts": limit must be an integer of at least 1, not 0',
		);
		expect(await rejectionMessage(collection.paginate({ page: 0 }))).toContain(
			'paginate on "posts": page must be an integer of at least 1, not 0',
		);
		expect(
			await rejectionMessage(collection.paginate({ pageSize: -1 })),
		).toContain(
			'paginate on "posts": pageSize must be an integer of at least 1, not -1',
		);
	});

	test('refuses a field the schema does not have', async () => {
		const collection = await seedPosts();
		expect(
			await rejectionMessage(
				collection.paginateByCursor({ orderBy: 'nope' as never }),
			),
		).toContain('has no field "nope" in its schema');
	});

	test('an empty collection gives an empty page and no cursor', async () => {
		const collection = getCollection(t.db, posts);
		await collection.sync();
		expect(await collection.paginateByCursor()).toEqual({
			items: [],
			nextCursor: null,
		});
	});
});

describe('collation', () => {
	const names = ['bob', 'Alice', 'carol', 'Bob', 'alice', 'Carol'];
	const collation = { locale: 'en', strength: 2 } as const;
	const folded = ['alice', 'alice', 'bob', 'bob', 'carol', 'carol'];

	async function seedNames() {
		const collection = getCollection(t.db, posts);
		await collection.sync();
		await collection.createMany(names.map((title) => ({ title, rank: 0 })));
		return collection;
	}

	const lower = (titles: string[]) => titles.map((t) => t.toLowerCase());

	test('without a collation, mixed-case names page in code point order', async () => {
		const collection = await seedNames();
		const pages = await walk((after) =>
			collection.paginateByCursor({ orderBy: 'title', limit: 2, after }),
		);
		expect(pages.flat()).toEqual([
			'Alice',
			'Bob',
			'Carol',
			'alice',
			'bob',
			'carol',
		]);
	});

	test('paginateByCursor with a collation keeps case-insensitive order across pages', async () => {
		const collection = await seedNames();
		for (const direction of ['asc', 'desc'] as const) {
			const pages = await walk((after) =>
				collection.paginateByCursor({
					orderBy: 'title',
					direction,
					limit: 2,
					after,
					collation,
				}),
			);
			expect(pages).toHaveLength(3);
			expect(lower(pages.flat())).toEqual(
				direction === 'asc' ? folded : [...folded].reverse(),
			);
			expect(new Set(pages.flat()).size).toBe(6);
		}
	});

	test('findMany and paginate take the collation', async () => {
		const collection = await seedNames();
		const found = await collection.findMany({ sort: { title: 1 }, collation });
		expect(lower(found.map((p) => p.title))).toEqual(folded);
		expect(
			await collection.findMany({ filter: { title: 'ALICE' }, collation }),
		).toHaveLength(2);
		expect(
			await collection.findFirst({ title: 'ALICE' }, { collation }),
		).toBeDefined();
		const page = await collection.paginate({ sort: { title: 1 }, collation });
		expect(lower(page.items.map((p) => p.title))).toEqual(folded);
		const filtered = await collection.paginate({
			filter: { title: 'ALICE' },
			collation,
		});
		expect(filtered.total).toBe(2);
	});
});
