import { describe, expect, test } from 'bun:test';
import { writePng } from '../../test/images';
import {
	jpegMarkers,
	pngChunks,
	pngWithText,
	webpChunks,
	webpWithMetadata,
	withComment,
	withExif,
	withIcc,
	withIptc,
	withTrailer,
} from '../../test/metadata';
import { rejection } from '../../test/rejection';
import { scene } from '../../test/scene';
import { ImageError } from '../errors/image-error';
import { sniffFormat } from '../input/sniff';
import { renderImage } from './render-image';
import { stripImage } from './strip-image';

const base = scene(); // 400x200
const png = writePng(base);
const jpeg = () => new Bun.Image(png).jpeg().bytes();
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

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

describe('renderImage: fit inside', () => {
	test('maxSide caps the long side and keeps the ratio', async () => {
		const out = await renderImage(png, { maxSide: 100, format: 'png' });
		expect([out.width, out.height]).toEqual([100, 50]);
		const decoded = await new Bun.Image(out.bytes).metadata();
		expect([decoded.width, decoded.height]).toEqual([100, 50]);
		expect(out.source).toEqual({ format: 'png', width: 400, height: 200 });
	});

	test('never upscales', async () => {
		const out = await renderImage(png, { maxSide: 2000, format: 'png' });
		expect([out.width, out.height]).toEqual([400, 200]);
	});

	test('a width and a height are a box the picture fits inside', async () => {
		const wide = await renderImage(png, {
			fit: 'inside',
			width: 200,
			height: 200,
			format: 'png',
		});
		expect([wide.width, wide.height]).toEqual([200, 100]);
		const onlyHeight = await renderImage(png, {
			fit: 'inside',
			height: 50,
			format: 'png',
		});
		expect([onlyHeight.width, onlyHeight.height]).toEqual([100, 50]);
	});

	test('an EXIF orientation swaps the sides before the cap', async () => {
		const rotated = withExif(await jpeg(), { orientation: 6 });
		const out = await renderImage(rotated, { maxSide: 100, format: 'jpeg' });
		expect([out.width, out.height]).toEqual([50, 100]);
		expect(out.source).toMatchObject({ width: 200, height: 400 });
	});

	test("format 'same' keeps the upload's format", async () => {
		const asJpeg = await renderImage(await jpeg(), {
			maxSide: 100,
			format: 'same',
		});
		expect(sniffFormat(asJpeg.bytes)).toBe('jpeg');
		expect(asJpeg.contentType).toBe('image/jpeg');
		const asPng = await renderImage(png, { maxSide: 100, format: 'same' });
		expect(sniffFormat(asPng.bytes)).toBe('png');
		expect(asPng.contentType).toBe('image/png');
		const webp = await new Bun.Image(png).webp().bytes();
		const asWebp = await renderImage(webp, { maxSide: 100, format: 'same' });
		expect(sniffFormat(asWebp.bytes)).toBe('webp');
		expect(asWebp.contentType).toBe('image/webp');
	});

	test('a 9000x2 source with maxSide gives 1024x1; without it, an ImageError', async () => {
		const wide = writePng({
			width: 9000,
			height: 2,
			channels: 3,
			pixels: new Uint8Array(9000 * 2 * 3).fill(128),
		});
		const out = await renderImage(wide, { maxSide: 1024, format: 'png' });
		expect([out.width, out.height]).toEqual([1024, 1]);
		const decoded = await new Bun.Image(out.bytes).metadata();
		expect([decoded.width, decoded.height]).toEqual([1024, 1]);
		await refused(
			renderImage(wide, { fit: 'inside', format: 'png' }),
			'TOO_LARGE',
			'dimensions',
		);
		await refused(stripImage(wide), 'TOO_LARGE', 'dimensions');
	});

	test('a crop is capped too', async () => {
		const out = await renderImage(png, {
			crop: { x: 0, y: 0, width: 200, height: 100 },
			maxSide: 50,
			format: 'png',
		});
		expect([out.width, out.height]).toEqual([50, 25]);
	});
});

describe('renderImage: metadata markers', () => {
	test('a JPEG loses APP1, APP2, APP13, COM and trailing data', async () => {
		const dirty = withTrailer(
			withComment(
				withIptc(
					withIcc(withExif(await jpeg(), { orientation: 1, gps: true })),
				),
				'comment-secret',
			),
			'trailer-secret',
		);
		const before = jpegMarkers(dirty);
		for (const marker of [0xe1, 0xe2, 0xed, 0xfe])
			expect(before).toContain(marker);
		const out = await renderImage(dirty, { maxSide: 100, format: 'same' });
		const after = jpegMarkers(out.bytes);
		for (const marker of [0xe1, 0xe2, 0xed, 0xfe])
			expect(after).not.toContain(marker);
		expect(text(out.bytes)).not.toMatch(
			/Exif|ICC_PROFILE|Photoshop|iptc-secret|comment-secret|trailer-secret/,
		);
		expect([...out.bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
	});

	test('a PNG loses tEXt, iTXt, eXIf and iCCP', async () => {
		const dirty = pngWithText(png);
		expect(pngChunks(dirty)).toEqual(
			expect.arrayContaining(['tEXt', 'iTXt', 'eXIf', 'iCCP']),
		);
		const out = await renderImage(dirty, { maxSide: 100, format: 'same' });
		const kept = pngChunks(out.bytes);
		for (const name of ['tEXt', 'iTXt', 'zTXt', 'eXIf', 'iCCP'])
			expect(kept).not.toContain(name);
		expect(text(out.bytes)).not.toMatch(/text-secret|itxt-secret/);
	});

	test('a WebP loses EXIF, XMP and ICCP', async () => {
		const webp = await new Bun.Image(png).webp().bytes();
		const dirty = webpWithMetadata(webp, { width: 400, height: 200 });
		expect(webpChunks(dirty)).toEqual(expect.arrayContaining(['EXIF', 'XMP ']));
		const out = await renderImage(dirty, { maxSide: 100, format: 'same' });
		const kept = webpChunks(out.bytes);
		for (const name of ['EXIF', 'XMP ', 'ICCP'])
			expect(kept).not.toContain(name);
		expect(text(out.bytes)).not.toMatch(/xmp-secret|Exif/);
	});
});

describe('stripImage', () => {
	test('re-encodes at the source size in the same format, metadata dropped', async () => {
		const dirty = withExif(await jpeg(), { orientation: 6, gps: true });
		const out = await stripImage(dirty);
		expect([out.width, out.height]).toEqual([200, 400]);
		expect(sniffFormat(out.bytes)).toBe('jpeg');
		expect(jpegMarkers(out.bytes)).not.toContain(0xe1);
	});
});

describe('renderImage: option refusals are ImageErrors', () => {
	test('out-of-range sizes and limits are INVALID_OPTIONS, never a TypeError', async () => {
		const cases: object[] = [
			{ maxSide: 0, format: 'png' },
			{ maxSide: 9000, format: 'png' },
			{ maxSide: 1.5, format: 'png' },
			{ width: 0, height: 10, format: 'png' },
			{ width: 10, height: 9000, format: 'png' },
			{ fit: 'inside', width: 9000, format: 'png' },
			{ maxSide: 10, format: 'jpeg', quality: 101 },
			{ maxSide: 10, format: 'png', maxBytes: 0 },
			{ maxSide: 10, format: 'png', maxPixels: 0 },
		];
		for (const options of cases) {
			await refused(
				renderImage(png, options as never),
				'INVALID_OPTIONS',
				'options',
			);
		}
	});

	test('a width or a height beside maxSide, or no size in fill mode, is INVALID_OPTIONS', async () => {
		await refused(
			renderImage(png, { maxSide: 10, width: 10, format: 'png' } as never),
			'INVALID_OPTIONS',
			'options',
		);
		await refused(
			renderImage(png, { format: 'png' } as never),
			'INVALID_OPTIONS',
			'options',
		);
		await refused(
			renderImage(png, { fit: 'fill', width: 10, format: 'png' } as never),
			'INVALID_OPTIONS',
			'options',
		);
	});

	test('an unknown fit is a TypeError, like an unknown format', async () => {
		const error = await rejection(
			renderImage(png, { fit: 'cover', maxSide: 10, format: 'png' } as never),
		);
		expect(error).toBeInstanceOf(TypeError);
	});
});
