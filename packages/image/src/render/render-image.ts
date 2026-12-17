import { cropPng } from '../crop/crop-png';
import { encodePng } from '../crop/png';
import { ImageError } from '../errors/image-error';
import { type ImageInput, readInput } from '../input/read-input';
import { type SniffedFormat, sniffFormat } from '../input/sniff';
import {
	assertRectFits,
	type Dimensions,
	type Rect,
	scaleRect,
	shrinkScaleFor,
} from '../process/geometry';
import { guarded, readDimensions, shrink } from '../process/process';
import { createLimit } from '../set/limit';
import {
	checkOptions,
	outputFormat,
	RENDER_CONTENT_TYPES,
	type RenderedImage,
	type RenderFormat,
	type RenderFormatOption,
	type RenderOptions,
	refuseQuality,
} from './options';
import { insideTarget } from './size';
import { stripMetadata } from './strip-metadata';

export type {
	CropRect,
	FillSize,
	InsideSize,
	RenderedImage,
	RenderFormat,
	RenderFormatOption,
	RenderOptions,
} from './options';
export { RENDER_CONTENT_TYPES } from './options';

/** Calls of `renderImage` decode two at a time, like a set's default. */
const limit = createLimit(2);

function encode(
	bytes: Uint8Array,
	sourceFormat: SniffedFormat,
	target: Dimensions,
	{ format, quality, maxPixels, upright }: Encoding,
): Promise<Uint8Array> {
	return guarded(sourceFormat, () => {
		// `autoOrient` only for the original upload: the intermediate PNG is upright.
		const resized = new Bun.Image(bytes, {
			maxPixels,
			autoOrient: upright,
		}).resize(target.width, target.height, { fit: 'fill' });
		if (format === 'png') return resized.png().bytes();
		if (format === 'jpeg') return resized.jpeg({ quality }).bytes();
		return resized.webp({ quality }).bytes();
	});
}

type Encoding = {
	format: RenderFormat;
	quality: number;
	maxPixels: number;
	upright: boolean;
};

/** The crop as an upright PNG, read from the shrunk picture without holding its pixels. */
async function cropToPng(
	bytes: Uint8Array,
	format: SniffedFormat,
	image: Dimensions,
	crop: Rect,
	target: Dimensions,
	maxPixels: number,
): Promise<Uint8Array> {
	const scale = shrinkScaleFor(crop, target);
	const shrunk = await shrink(bytes, format, image, scale, maxPixels);
	const region = await cropPng(
		shrunk,
		(size) => scaleRect(crop, scale, size),
		maxPixels,
	);
	return encodePng(region);
}

/**
 * One picture from an upload: checked by its first bytes, the optional
 * rectangle `crop` kept, resized to `width` x `height` (never enlarged) and
 * encoded as JPEG, WebP or PNG with every metadata stripped. Same limits,
 * orientation and refusals as `ImageSet.process`; `INVALID_CROP` for a
 * rectangle that is badly shaped or outside the picture, `TOO_SMALL` when the
 * crop is smaller than `width` x `height` on either side.
 *
 * With `maxSide` (or `fit: 'inside'` and a `width` and/or `height`) the ratio
 * is kept and the long side capped instead: nothing is enlarged, and a
 * `format: 'same'` keeps the upload's format. A side over 8192 pixels is
 * `TOO_LARGE` (`dimensions`), and an option out of range is `INVALID_OPTIONS`.
 *
 * ```ts
 * const { bytes, contentType } = await renderImage(blob, {
 *   crop: { x: 0, y: 120, width: 1600, height: 900 },
 *   width: 800,
 *   height: 450,
 *   format: 'jpeg',
 * });
 * ```
 */
export async function renderImage<F extends RenderFormatOption>(
	input: ImageInput,
	options: RenderOptions<F>,
): Promise<RenderedImage<F>> {
	const { size, quality, maxBytes, maxPixels } = checkOptions(options);
	const { signal, crop } = options;
	signal?.throwIfAborted();
	const bytes = await readInput(input, maxBytes);
	signal?.throwIfAborted();
	const format = sniffFormat(bytes);
	if (format === undefined) {
		throw new ImageError(
			'UNSUPPORTED_TYPE',
			'format',
			'the upload is not a JPEG, PNG, WebP or HEIC',
		);
	}
	const written = outputFormat(options.format, format);
	// `'same'` resolved to a PNG: the same refusal as an explicit `'png'`.
	if (written === 'png') refuseQuality(options.quality);
	return limit(async () => {
		signal?.throwIfAborted();
		const image = await readDimensions(bytes, format, maxPixels);
		signal?.throwIfAborted();
		if (crop !== undefined) assertRectFits(crop, image);
		const kept = crop ?? image;
		if (
			size.fit === 'fill' &&
			(kept.width < size.width || kept.height < size.height)
		) {
			throw new ImageError(
				'TOO_SMALL',
				'dimensions',
				`the ${crop ? 'crop' : 'image'} is ${kept.width}x${kept.height}, under the ${size.width}x${size.height} asked for`,
			);
		}
		const target =
			size.fit === 'fill'
				? { width: size.width, height: size.height }
				: insideTarget(kept, size);
		const encoding = { format: written, quality, maxPixels };
		const realCrop =
			crop !== undefined &&
			(crop.x !== 0 ||
				crop.y !== 0 ||
				crop.width !== image.width ||
				crop.height !== image.height);
		let out: Uint8Array;
		if (realCrop) {
			// `Bun.Image` has no crop: the region is cut from a shrunk PNG.
			const png = await cropToPng(
				bytes,
				format,
				image,
				crop,
				target,
				maxPixels,
			);
			signal?.throwIfAborted();
			out = await encode(png, 'png', target, { ...encoding, upright: false });
		} else {
			out = await encode(bytes, format, target, { ...encoding, upright: true });
		}
		// Bun carries an ICC profile into what it encodes: drop every metadata
		// block at the container level, whatever the path.
		out = stripMetadata(out, written);
		signal?.throwIfAborted();
		return {
			source: { format, ...image },
			bytes: out,
			width: target.width,
			height: target.height,
			contentType: RENDER_CONTENT_TYPES[written],
		} as RenderedImage<F>;
	});
}
