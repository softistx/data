import { describe, expect, test } from 'bun:test';
import { encryptedPdf, lines, textPdf, twoPagePdf } from '../../test/pdf';
import { rejection } from '../../test/rejection';
import { ImageError } from '../errors/image-error';
import { extractPdfText } from './extract-pdf-text';

const three = textPdf([
	lines('First page', 'second line'),
	lines('Page two'),
	lines('The third'),
]);

async function refused(
	promise: Promise<unknown>,
	code: string,
	reason: string,
) {
	const error = await rejection(promise);
	expect(error).toBeInstanceOf(ImageError);
	expect((error as ImageError).code).toBe(code as never);
	expect((error as ImageError).reason).toBe(reason as never);
}

describe('extractPdfText', () => {
	test('reads every page, a form feed between two', async () => {
		expect(await extractPdfText(three)).toEqual({
			text: 'First page\nsecond line\fPage two\fThe third',
			pages: 3,
			pagesRead: 3,
			truncated: false,
		});
	});

	test('a page without text keeps the place of the ones after it', async () => {
		const pdf = textPdf(['', lines('two'), '', lines('four'), '']);
		const { text, pagesRead, truncated } = await extractPdfText(pdf);
		expect(text).toBe('\ftwo\f\ffour');
		expect([pagesRead, truncated]).toEqual([5, false]);
	});

	test('accents, and a ligature written out', async () => {
		const pdf = textPdf([
			`BT /F1 12 Tf 10 180 Td (d\\351j\\340 \\347a, \\234uvre) Tj ET
BT /F2 12 Tf 10 160 Td (\\001) Tj /F1 12 Tf (n) Tj ET`,
		]);
		const { text } = await extractPdfText(pdf);
		expect(text).toBe('déjà ça, œuvre\nfin');
	});

	test('right-to-left letters drawn left to right come in reading order', async () => {
		// Drawn as they are seen: final mem, lamed, shin.
		const pdf = textPdf(['BT /F2 12 Tf 10 180 Td (\\005\\004\\003) Tj ET']);
		expect((await extractPdfText(pdf)).text).toBe('שלם');
	});

	test('a PDF with no text layer is empty text, not an error', async () => {
		expect(await extractPdfText(twoPagePdf())).toEqual({
			text: '',
			pages: 2,
			pagesRead: 2,
			truncated: false,
		});
	});

	test('the caller keeps its buffer', async () => {
		const copy = three.slice();
		await extractPdfText(copy);
		expect(Buffer.from(copy).equals(three)).toBe(true);
	});
});

describe('extractPdfText: bounds', () => {
	test('the cap never cuts a character, and stops reading', async () => {
		// "aé": 1 + 2 bytes. 2 bytes hold "a" alone.
		const accent = textPdf([lines('a\\351'), lines('next')]);
		expect(await extractPdfText(accent, { maxTextBytes: 2 })).toEqual({
			text: 'a',
			pages: 2,
			pagesRead: 1,
			truncated: true,
		});
		// An emoji is 4 bytes and two UTF-16 units.
		const emoji = textPdf(['BT /F2 12 Tf 10 180 Td (\\002\\002) Tj ET']);
		const out = await extractPdfText(emoji, { maxTextBytes: 7 });
		expect(out.text).toBe('😀');
		expect(out.truncated).toBe(true);
	});

	test('text that exactly fills the cap is whole only on the last page', async () => {
		const exact = textPdf([lines('abc')]);
		expect(await extractPdfText(exact, { maxTextBytes: 3 })).toMatchObject({
			text: 'abc',
			truncated: false,
		});
		const more = await extractPdfText(three, { maxTextBytes: 22 });
		expect(more).toEqual({
			text: 'First page\nsecond line',
			pages: 3,
			pagesRead: 1,
			truncated: true,
		});
	});

	test('the page breaks count against the cap', async () => {
		const out = await extractPdfText(three, { maxTextBytes: 24 });
		expect(out.text).toBe('First page\nsecond line\fP');
		expect(out.pagesRead).toBe(2);
	});

	test('maxPages leaves the rest unread and says so', async () => {
		expect(await extractPdfText(three, { maxPages: 2 })).toEqual({
			text: 'First page\nsecond line\fPage two',
			pages: 3,
			pagesRead: 2,
			truncated: true,
		});
	});

	test('a signal aborted before or during the reading rejects with its reason', async () => {
		const reason = new Error('stop');
		const signal = AbortSignal.abort(reason);
		expect(await rejection(extractPdfText(three, { signal }))).toBe(reason);
		const controller = new AbortController();
		const many = textPdf(Array.from({ length: 500 }, () => lines('word')));
		const pending = rejection(
			extractPdfText(many, { signal: controller.signal }),
		);
		setTimeout(() => controller.abort(reason), 5);
		expect(await pending).toBe(reason);
	});
});

describe('extractPdfText: refusals', () => {
	test('bytes that are not a PDF, or too many', async () => {
		await refused(
			extractPdfText(new Uint8Array([1, 2, 3, 4, 5, 6])),
			'UNSUPPORTED_TYPE',
			'format',
		);
		await refused(
			extractPdfText(three, { maxBytes: 10 }),
			'TOO_LARGE',
			'bytes',
		);
	});

	test('a damaged PDF', async () => {
		const broken = new TextEncoder().encode('%PDF-1.4\nnot a document at all');
		await refused(extractPdfText(broken), 'UNDECODABLE', 'decode');
	});

	test('an encrypted PDF', async () => {
		const error = await rejection(extractPdfText(encryptedPdf()));
		expect(error).toBeInstanceOf(ImageError);
		expect((error as ImageError).reason).toBe('decode');
		expect(((error as Error).cause as Error).name).toBe('PasswordException');
	});

	test('bad options are TypeErrors', async () => {
		for (const options of [{ maxTextBytes: 0 }, { maxPages: 1.5 }]) {
			expect(await rejection(extractPdfText(three, options))).toBeInstanceOf(
				TypeError,
			);
		}
	});
});
