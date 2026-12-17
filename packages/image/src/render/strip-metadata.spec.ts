import { describe, expect, test } from 'bun:test';
import { writePng } from '../../test/images';
import {
	ICC_TEXT,
	jpegMarkers,
	pngChunks,
	pngWithText,
	webpChunks,
	webpWithMetadata,
	withComment,
	withExif,
	withIcc,
} from '../../test/metadata';
import { scene } from '../../test/scene';
import { stripMetadata } from './strip-metadata';

// What a `renderImage` crop cannot show: its PNG round trip already drops the
// metadata, so only the strippers themselves are checked on a dirty picture.
const png = writePng(scene());
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

describe('stripMetadata', () => {
	test('a JPEG loses its metadata segments and stays decodable', async () => {
		const jpeg = await new Bun.Image(png).jpeg().bytes();
		const dirty = withIcc(
			withComment(withExif(jpeg, { orientation: 1, gps: true }), 'c-secret'),
		);
		const out = stripMetadata(dirty, 'jpeg');
		for (const marker of [0xe1, 0xe2, 0xfe])
			expect(jpegMarkers(out)).not.toContain(marker);
		expect(text(out)).not.toContain(ICC_TEXT);
		expect((await new Bun.Image(out).metadata()).width).toBe(400);
	});

	test('a JPEG with a fill byte or a restart marker before a segment is read right', () => {
		const dirty = new Uint8Array([
			0xff,
			0xd8,
			0xff,
			0xff,
			0xfe,
			0x00,
			0x05,
			0x61,
			0x62,
			0x63, // fill, COM
			0xff,
			0xd0, // standalone RST0
			0xff,
			0xda,
			0x00,
			0x02,
			0x01,
		]);
		const out = stripMetadata(dirty, 'jpeg');
		expect([...out]).toEqual([
			0xff, 0xd8, 0xff, 0xd0, 0xff, 0xda, 0x00, 0x02, 0x01,
		]);
	});

	test('a PNG loses its text and profile chunks', () => {
		const out = stripMetadata(pngWithText(png), 'png');
		for (const name of ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'iCCP'])
			expect(pngChunks(out)).not.toContain(name);
		expect(pngChunks(out)).toContain('IDAT');
	});

	test('a WebP loses ICCP, EXIF and XMP and its VP8X flags', async () => {
		const webp = await new Bun.Image(png).webp().bytes();
		const out = stripMetadata(
			webpWithMetadata(webp, { width: 400, height: 200 }),
			'webp',
		);
		for (const name of ['ICCP', 'EXIF', 'XMP '])
			expect(webpChunks(out)).not.toContain(name);
		expect((out[20] as number) & 0x2c).toBe(0);
		expect((await new Bun.Image(out).metadata()).width).toBe(400);
	});

	test('short or non-WebP bytes come back unchanged', () => {
		const short = new Uint8Array([1, 2, 3]);
		expect(stripMetadata(short, 'webp')).toBe(short);
		const other = new Uint8Array(40).fill(7);
		expect(stripMetadata(other, 'webp')).toBe(other);
		expect(stripMetadata(short, 'jpeg')).toBe(short);
	});
});
