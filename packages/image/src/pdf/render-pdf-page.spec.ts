import { describe, expect, test } from 'bun:test';
import { encryptedPdf, twoPagePdf } from '../../test/pdf';
import { rejection } from '../../test/rejection';
import { isNear, pixelsOf, sample } from '../../test/scene';
import { ImageError } from '../errors/image-error';
import { sniffFormat } from '../input/sniff';
import { renderPdfFirstPage, renderPdfPage } from './render-pdf-page';

const pdf = twoPagePdf();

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

describe('renderPdfFirstPage', () => {
	test('renders page 1 to a WebP at the asked width, ratio kept', async () => {
		const out = await renderPdfFirstPage(pdf, { width: 100, format: 'webp' });
		expect([out.width, out.height]).toEqual([100, 50]);
		expect(out.contentType).toBe('image/webp');
		expect(sniffFormat(out.bytes)).toBe('webp');
		expect(out.source).toEqual({
			format: 'pdf',
			pages: 2,
			width: 200,
			height: 100,
		});
		const pixels = await pixelsOf(out.bytes);
		// The left half is the black bar, the right half the white page.
		expect(isNear(sample(pixels, 0.25, 0.5), [0, 0, 0])).toBe(true);
		expect(isNear(sample(pixels, 0.75, 0.5), [255, 255, 255])).toBe(true);
	});

	test('accepts a Blob and a stream, and PNG and JPEG output', async () => {
		const blob = await renderPdfFirstPage(new Blob([pdf.slice()]), {
			width: 40,
			format: 'png',
		});
		expect(sniffFormat(blob.bytes)).toBe('png');
		expect(blob.contentType).toBe('image/png');
		const stream = new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(pdf);
				c.close();
			},
		});
		const jpeg = await renderPdfFirstPage(stream, {
			width: 40,
			format: 'jpeg',
			quality: 70,
		});
		expect(sniffFormat(jpeg.bytes)).toBe('jpeg');
	});

	test('height caps the output and the page is fitted inside', async () => {
		const out = await renderPdfFirstPage(pdf, {
			width: 200,
			height: 25,
			format: 'png',
		});
		expect([out.width, out.height]).toEqual([50, 25]);
	});

	test('the caller keeps its buffer', async () => {
		const copy = pdf.slice();
		await renderPdfFirstPage(copy, { width: 20, format: 'png' });
		expect(copy.byteLength).toBe(pdf.byteLength);
	});
});

describe('renderPdfPage', () => {
	test('draws the asked page, and page 1 by default', async () => {
		const second = await renderPdfPage(pdf, {
			page: 2,
			width: 100,
			format: 'png',
		});
		// Page 2 is a blank square.
		expect([second.width, second.height]).toEqual([100, 100]);
		expect(second.source).toEqual({
			format: 'pdf',
			pages: 2,
			width: 50,
			height: 50,
		});
		const pixels = await pixelsOf(second.bytes);
		expect(isNear(sample(pixels, 0.25, 0.5), [255, 255, 255])).toBe(true);
		const first = await renderPdfPage(pdf, { width: 100, format: 'png' });
		expect([first.width, first.height]).toEqual([100, 50]);
	});

	test('a page the document does not have, or no page number', async () => {
		for (const page of [3, 0, -1, 1.5, Number.NaN]) {
			await refused(
				renderPdfPage(pdf, { page, width: 10, format: 'png' }),
				'INVALID_OPTIONS',
				'options',
			);
		}
	});

	test('an encrypted PDF', async () => {
		await refused(
			renderPdfPage(encryptedPdf(), { page: 1, width: 10, format: 'png' }),
			'UNDECODABLE',
			'decode',
		);
	});
});

describe('renderPdfFirstPage: refusals', () => {
	test('bytes that are not a PDF', async () => {
		await refused(
			renderPdfFirstPage(new Uint8Array([1, 2, 3, 4, 5, 6]), {
				width: 10,
				format: 'webp',
			}),
			'UNSUPPORTED_TYPE',
			'format',
		);
	});

	test('a PDF over maxBytes', async () => {
		await refused(
			renderPdfFirstPage(pdf, { width: 10, format: 'webp', maxBytes: 10 }),
			'TOO_LARGE',
			'bytes',
		);
	});

	test('a damaged PDF', async () => {
		const broken = new TextEncoder().encode('%PDF-1.4\nnot a document at all');
		await refused(
			renderPdfFirstPage(broken, { width: 10, format: 'webp' }),
			'UNDECODABLE',
			'decode',
		);
	});

	test('a page that renders over maxPixels', async () => {
		await refused(
			renderPdfFirstPage(pdf, { width: 200, format: 'webp', maxPixels: 1000 }),
			'TOO_LARGE',
			'pixels',
		);
	});

	test('bad options are TypeErrors', async () => {
		expect(
			await rejection(renderPdfFirstPage(pdf, { width: 0, format: 'webp' })),
		).toBeInstanceOf(TypeError);
		expect(
			await rejection(
				renderPdfFirstPage(pdf, { width: 10, format: 'png', quality: 5 }),
			),
		).toBeInstanceOf(TypeError);
		expect(
			await rejection(
				renderPdfFirstPage(pdf, { width: 10, format: 'gif' as never }),
			),
		).toBeInstanceOf(TypeError);
	});

	test('an aborted signal rejects with its reason', async () => {
		const reason = new Error('stop');
		const error = await rejection(
			renderPdfFirstPage(pdf, {
				width: 10,
				format: 'webp',
				signal: AbortSignal.abort(reason),
			}),
		);
		expect(error).toBe(reason);
	});
});
