import { afterEach, describe, expect, test } from 'bun:test';
import { pattern, writePng } from '../../test/images';
import { pixelsOf } from '../../test/scene';
import { sniffFormat } from '../input/sniff';
import { defineImageSet } from '../set/define-image-set';

type Encoder = 'png' | 'webp';
type Proto = Record<Encoder, (...args: unknown[]) => unknown>;
const proto = Bun.Image.prototype as unknown as Proto;
const originals = { png: proto.png, webp: proto.webp };

afterEach(() => {
	proto.png = originals.png;
	proto.webp = originals.webp;
});

/** Counts every `png()` and `webp()` Bun is asked for, with their options. */
function spyEncoders() {
	const calls: { encoder: Encoder; options: unknown }[] = [];
	for (const encoder of ['png', 'webp'] as const) {
		proto[encoder] = function (this: unknown, ...args: unknown[]) {
			calls.push({ encoder, options: args[0] });
			return originals[encoder].apply(this, args);
		};
	}
	return calls;
}

/** The RIFF chunk a WebP opens with: `VP8 ` (lossy) or `VP8L` (lossless). */
const webpChunk = (bytes: Uint8Array) =>
	new TextDecoder().decode(bytes.subarray(12, 16));

const source = writePng(pattern(300, 200, 3));

describe('process: the output format', () => {
	test('format png gives image/png squares of each size', async () => {
		const set = defineImageSet({ sizes: [64, 32], format: 'png' });
		const result = await set.process(source);
		expect(result.variants.map((v) => v.size)).toEqual([64, 32]);
		for (const variant of result.variants) {
			expect(variant.contentType).toBe('image/png');
			expect(sniffFormat(variant.bytes)).toBe('png');
			const meta = await new Bun.Image(variant.bytes).metadata();
			expect([meta.format, meta.width, meta.height]).toEqual([
				'png',
				variant.size,
				variant.size,
			]);
			expect([variant.width, variant.height]).toEqual([
				variant.size,
				variant.size,
			]);
		}
	});

	test('a png variant is encoded once, from the decoded source, never through WebP', async () => {
		const calls = spyEncoders();
		await defineImageSet({ sizes: [64, 32], format: 'png' }).process(source);
		expect(calls.filter((c) => c.encoder === 'webp')).toEqual([]);
		// The shrink's PNG, then one PNG per size.
		expect(calls.filter((c) => c.encoder === 'png')).toHaveLength(1 + 2);
	});

	test('the set says its format and content type', () => {
		const png = defineImageSet({ format: 'png' });
		expect([png.format, png.contentType]).toEqual(['png', 'image/png']);
		const webp = defineImageSet();
		expect([webp.format, webp.contentType]).toEqual(['webp', 'image/webp']);
	});

	test('lossless gives a lossless WebP, pixel for pixel the PNG variant', async () => {
		const lossless = await defineImageSet({
			sizes: [64],
			lossless: true,
		}).process(source);
		const png = await defineImageSet({ sizes: [64], format: 'png' }).process(
			source,
		);
		const [variant] = lossless.variants;
		if (!variant) throw new Error('no variant');
		expect(variant.contentType).toBe('image/webp');
		expect(webpChunk(variant.bytes)).toBe('VP8L');
		const got = await pixelsOf(variant.bytes);
		const want = await pixelsOf(png.variants[0]?.bytes as Uint8Array);
		expect(Buffer.from(got.pixels).equals(Buffer.from(want.pixels))).toBe(true);
	});

	test('lossless asks Bun for webp({ lossless: true })', async () => {
		const calls = spyEncoders();
		await defineImageSet({ sizes: [32], lossless: true }).process(source);
		expect(calls.filter((c) => c.encoder === 'webp')).toEqual([
			{ encoder: 'webp', options: { quality: 80, lossless: true } },
		]);
	});

	test('the default is unchanged: lossy WebP at quality 80', async () => {
		const calls = spyEncoders();
		const result = await defineImageSet({ sizes: [32] }).process(source);
		expect(calls.filter((c) => c.encoder === 'webp')).toEqual([
			{ encoder: 'webp', options: { quality: 80 } },
		]);
		const [variant] = result.variants;
		expect(variant?.contentType).toBe('image/webp');
		expect(webpChunk(variant?.bytes as Uint8Array)).toBe('VP8 ');
	});
});
