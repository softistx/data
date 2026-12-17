import { describe, expect, test } from 'bun:test';
import { pattern, writePng } from '../../test/images';
import { withExif } from '../../test/metadata';
import { rejection } from '../../test/rejection';
import { isNear, PALETTE, pixelsOf, sample, scene } from '../../test/scene';
import { ImageError } from '../errors/image-error';
import { sniffFormat } from '../input/sniff';
import { renderImage } from './render-image';

const png = writePng(scene());
const colour = (row: number, column: number) =>
	PALETTE[row]?.[column] as readonly number[];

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

describe('renderImage: rectangles', () => {
	test('a 2x1 block rectangle keeps its ratio and colours', async () => {
		// Blocks (row 0, columns 1 and 2): green then blue.
		const out = await renderImage(png, {
			crop: { x: 100, y: 0, width: 200, height: 100 },
			width: 100,
			height: 50,
			format: 'png',
		});
		expect([out.width, out.height]).toEqual([100, 50]);
		const pixels = await pixelsOf(out.bytes);
		expect([pixels.width, pixels.height]).toEqual([100, 50]);
		expect(isNear(sample(pixels, 0.25, 0.5), colour(0, 1))).toBe(true);
		expect(isNear(sample(pixels, 0.75, 0.5), colour(0, 2))).toBe(true);
		expect(out.source).toEqual({ format: 'png', width: 400, height: 200 });
	});

	test('focal-style offsets that are not block aligned land on the right block', async () => {
		// A 100x100 window starting at (250, 50) sits in block (0,3)/(1,2).. check the centre.
		const out = await renderImage(png, {
			crop: { x: 300, y: 100, width: 100, height: 100 },
			width: 40,
			height: 40,
			format: 'png',
		});
		const pixels = await pixelsOf(out.bytes);
		expect(isNear(sample(pixels, 0.5, 0.5), colour(1, 3))).toBe(true);
	});

	test('a tall rectangle and a rectangle touching the bottom-right edge', async () => {
		const out = await renderImage(png, {
			crop: { x: 300, y: 0, width: 100, height: 200 },
			width: 50,
			height: 100,
			format: 'png',
		});
		const pixels = await pixelsOf(out.bytes);
		expect(isNear(sample(pixels, 0.5, 0.25), colour(0, 3))).toBe(true);
		expect(isNear(sample(pixels, 0.5, 0.75), colour(1, 3))).toBe(true);
	});

	test('no crop renders the whole picture', async () => {
		const out = await renderImage(png, {
			width: 200,
			height: 100,
			format: 'png',
		});
		const pixels = await pixelsOf(out.bytes);
		expect(isNear(sample(pixels, 0.125, 0.25), colour(0, 0))).toBe(true);
		expect(isNear(sample(pixels, 0.875, 0.75), colour(1, 3))).toBe(true);
	});

	test('a crop that is the whole picture equals no crop', async () => {
		const out = await renderImage(png, {
			crop: { x: 0, y: 0, width: 400, height: 200 },
			width: 200,
			height: 100,
			format: 'png',
		});
		const pixels = await pixelsOf(out.bytes);
		expect(isNear(sample(pixels, 0.875, 0.25), colour(0, 3))).toBe(true);
	});

	test('a crop is in the upright frame: the JPEG EXIF orientation is applied first', async () => {
		const jpeg = await new Bun.Image(png).jpeg().bytes();
		const rotated = withExif(jpeg, { orientation: 6 }); // shown rotated 90 degrees clockwise
		const out = await renderImage(rotated, {
			crop: { x: 0, y: 0, width: 100, height: 100 },
			width: 50,
			height: 50,
			format: 'png',
		});
		expect(out.source.width).toBe(200);
		expect(out.source.height).toBe(400);
		// The upright top-left is the stored bottom-left block.
		const pixels = await pixelsOf(out.bytes);
		expect(isNear(sample(pixels, 0.5, 0.5), colour(1, 0))).toBe(true);
	});
});

describe('renderImage: size', () => {
	test('never enlarges: a target over the crop is TOO_SMALL', async () => {
		await refused(
			renderImage(png, {
				crop: { x: 0, y: 0, width: 100, height: 100 },
				width: 101,
				height: 50,
				format: 'jpeg',
			}),
			'TOO_SMALL',
			'dimensions',
		);
		await refused(
			renderImage(png, { width: 401, height: 10, format: 'jpeg' }),
			'TOO_SMALL',
			'dimensions',
		);
	});

	test('a target equal to the crop is allowed (the caller clamps to it)', async () => {
		const out = await renderImage(png, {
			crop: { x: 0, y: 0, width: 150, height: 90 },
			width: 150,
			height: 90,
			format: 'webp',
		});
		expect([out.width, out.height]).toEqual([150, 90]);
	});
});

describe('renderImage: formats', () => {
	for (const [format, contentType] of [
		['jpeg', 'image/jpeg'],
		['webp', 'image/webp'],
		['png', 'image/png'],
	] as const) {
		test(`${format} gives ${contentType}`, async () => {
			const out = await renderImage(png, {
				crop: { x: 0, y: 0, width: 200, height: 100 },
				width: 100,
				height: 50,
				format,
			});
			expect(out.contentType).toBe(contentType);
			expect(sniffFormat(out.bytes)).toBe(format);
			const pixels = await pixelsOf(out.bytes);
			expect([pixels.width, pixels.height]).toEqual([100, 50]);
			expect(isNear(sample(pixels, 0.25, 0.5), colour(0, 0))).toBe(true);
		});
	}

	test('quality changes the size of a JPEG', async () => {
		const source = writePng(pattern(400, 300, 3));
		const options = { width: 400, height: 300, format: 'jpeg' } as const;
		const low = await renderImage(source, { ...options, quality: 10 });
		const high = await renderImage(source, { ...options, quality: 95 });
		expect(low.bytes.length).toBeLessThan(high.bytes.length);
	});

	test('a source with alpha gives a JPEG', async () => {
		const out = await renderImage(writePng(scene(4, 2, 4)), {
			width: 100,
			height: 50,
			format: 'jpeg',
		});
		expect(sniffFormat(out.bytes)).toBe('jpeg');
	});

	test('metadata is stripped', async () => {
		const jpeg = withExif(await new Bun.Image(png).jpeg().bytes(), {
			orientation: 1,
			gps: true,
		});
		const out = await renderImage(jpeg, {
			width: 100,
			height: 50,
			format: 'jpeg',
		});
		expect(Buffer.from(out.bytes).includes(Buffer.from('Exif'))).toBe(false);
	});
});

describe('renderImage: refusals', () => {
	test('badly shaped or outside crops are INVALID_CROP', async () => {
		const base = { width: 10, height: 10, format: 'png' } as const;
		for (const crop of [
			{ x: 0, y: 0, width: 0, height: 10 },
			{ x: -1, y: 0, width: 10, height: 10 },
			{ x: 0, y: 0, width: 10.5, height: 10 },
			{ x: 395, y: 0, width: 10, height: 10 },
			{ x: 0, y: 195, width: 10, height: 10 },
			{ x: 0, y: 0, width: 10 } as never,
			null as never,
		]) {
			await refused(
				renderImage(png, { ...base, crop }),
				'INVALID_CROP',
				'crop',
			);
		}
	});

	test('maxBytes and maxPixels', async () => {
		const base = { width: 10, height: 10, format: 'png' } as const;
		await refused(
			renderImage(png, { ...base, maxBytes: png.length - 1 }),
			'TOO_LARGE',
			'bytes',
		);
		await refused(
			renderImage(png, { ...base, maxPixels: 100 * 100 }),
			'TOO_LARGE',
			'pixels',
		);
	});

	test('a cropped call also refuses over maxPixels', async () => {
		await refused(
			renderImage(png, {
				crop: { x: 0, y: 0, width: 100, height: 100 },
				width: 10,
				height: 10,
				format: 'png',
				maxPixels: 100 * 100,
			}),
			'TOO_LARGE',
			'pixels',
		);
	});

	test('garbage and damaged bytes', async () => {
		const base = { width: 10, height: 10, format: 'png' } as const;
		await refused(
			renderImage(new Uint8Array(64), base),
			'UNSUPPORTED_TYPE',
			'format',
		);
		await refused(
			renderImage(png.slice(0, 300), base),
			'UNDECODABLE',
			'decode',
		);
	});

	test('a wrong kind of option is a TypeError naming the option', async () => {
		const ok = { width: 10, height: 10, format: 'png' } as const;
		const bad: [object, RegExp][] = [
			[
				{ ...ok, format: 'gif' },
				/format must be 'jpeg', 'webp', 'png' or 'same'/,
			],
			[{ ...ok, quality: 50 }, /quality applies to JPEG and WebP only/],
		];
		for (const [options, message] of bad) {
			const error = await rejection(renderImage(png, options as never));
			expect(error).toBeInstanceOf(TypeError);
			expect((error as Error).message).toMatch(message);
		}
	});

	test('an out-of-range option is an INVALID_OPTIONS refusal naming the option', async () => {
		const ok = { width: 10, height: 10, format: 'png' } as const;
		const bad: [object, RegExp][] = [
			[{ ...ok, width: 0 }, /width must be a whole number of 1 to 8192/],
			[{ ...ok, height: 1.5 }, /height must be/],
			[{ ...ok, format: 'jpeg', quality: 101 }, /quality must be/],
			[{ ...ok, maxBytes: 0 }, /maxBytes must be/],
			[{ ...ok, maxPixels: 0 }, /maxPixels must be/],
		];
		for (const [options, message] of bad) {
			const error = await rejection(renderImage(png, options as never));
			expect(error).toBeInstanceOf(ImageError);
			expect((error as ImageError).code).toBe('INVALID_OPTIONS');
			expect((error as Error).message).toMatch(message);
		}
	});
});

describe('renderImage: abort', () => {
	test('an aborted signal rejects with its reason, before anything is read', async () => {
		const controller = new AbortController();
		const reason = new Error('stop');
		controller.abort(reason);
		const error = await rejection(
			renderImage(png, {
				width: 10,
				height: 10,
				format: 'png',
				signal: controller.signal,
			}),
		);
		expect(error).toBe(reason);
	});

	test('an abort while waiting for a decode slot rejects', async () => {
		const controller = new AbortController();
		const big = writePng(pattern(1200, 1200, 3));
		const options = { width: 600, height: 600, format: 'png' } as const;
		const running = [renderImage(big, options), renderImage(big, options)];
		const waiting = renderImage(big, { ...options, signal: controller.signal });
		controller.abort();
		const error = await rejection(waiting);
		expect((error as Error).name).toBe('AbortError');
		await Promise.all(running);
	});

	test('concurrent calls all finish', async () => {
		const results = await Promise.all(
			Array.from({ length: 5 }, () =>
				renderImage(png, {
					crop: { x: 100, y: 0, width: 200, height: 100 },
					width: 50,
					height: 25,
					format: 'jpeg',
				}),
			),
		);
		expect(results.every((r) => r.width === 50)).toBe(true);
	});
});
