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
import { isWhole } from '../set/whole';

/** The formats `renderImage` writes. */
export type RenderFormat = 'jpeg' | 'webp' | 'png';

/** The content type of each render format. */
export const RENDER_CONTENT_TYPES = Object.freeze({
	jpeg: 'image/jpeg',
	webp: 'image/webp',
	png: 'image/png',
} as const);

/** A rectangle to keep, in pixels of the auto-oriented picture. */
export type CropRect = Rect;

export type RenderOptions<F extends RenderFormat = RenderFormat> = {
	/** The rectangle to keep. Default: the whole (upright) picture. */
	crop?: CropRect;
	/** The output width, 1 to 8192. The crop is never enlarged to it. */
	width: number;
	/** The output height, 1 to 8192. The crop is never enlarged to it. */
	height: number;
	format: F;
	/** JPEG or WebP quality, 1 to 100. Default 80. Refused with `png`. */
	quality?: number;
	/** The upload's byte limit. Default 5 MiB. */
	maxBytes?: number;
	/** The most pixels the upload may claim. Default 25 000 000. */
	maxPixels?: number;
	/** Aborts the call: it rejects with the signal's reason. */
	signal?: AbortSignal;
};

export type RenderedImage<F extends RenderFormat = RenderFormat> = {
	/** The upload as read: its format and its oriented size. */
	source: { format: SniffedFormat; width: number; height: number };
	bytes: Uint8Array;
	width: number;
	height: number;
	contentType: (typeof RENDER_CONTENT_TYPES)[F];
};

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_PIXELS = 25_000_000;
const DEFAULT_QUALITY = 80;
const MAX_SIDE = 8192;

/** Calls of `renderImage` decode two at a time, like a set's default. */
const limit = createLimit(2);

function whole(name: string, value: unknown, min: number, max?: number) {
	if (!isWhole(value, min, max)) {
		const range = max === undefined ? `${min} or more` : `${min} to ${max}`;
		throw new TypeError(
			`${name} must be a whole number of ${range}, got ${String(value)}`,
		);
	}
	return value;
}

function checkOptions(options: RenderOptions) {
	const { format } = options;
	if (format !== 'jpeg' && format !== 'webp' && format !== 'png') {
		throw new TypeError(
			`format must be 'jpeg', 'webp' or 'png', got ${String(format)}`,
		);
	}
	if (format === 'png' && options.quality !== undefined) {
		throw new TypeError(
			'quality applies to JPEG and WebP only: a PNG is always lossless',
		);
	}
	return {
		width: whole('width', options.width, 1, MAX_SIDE),
		height: whole('height', options.height, 1, MAX_SIDE),
		quality: whole('quality', options.quality ?? DEFAULT_QUALITY, 1, 100),
		maxBytes: whole('maxBytes', options.maxBytes ?? DEFAULT_MAX_BYTES, 1),
		maxPixels: whole('maxPixels', options.maxPixels ?? DEFAULT_MAX_PIXELS, 1),
	};
}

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

const coversImage = (crop: Rect, image: Dimensions) =>
	crop.x === 0 &&
	crop.y === 0 &&
	crop.width === image.width &&
	crop.height === image.height;

/**
 * One picture from an upload: checked by its first bytes, the optional
 * rectangle `crop` kept, resized to `width` x `height` (never enlarged) and
 * encoded as JPEG, WebP or PNG with every metadata stripped. Same limits,
 * orientation and refusals as `ImageSet.process`; `INVALID_CROP` for a
 * rectangle that is badly shaped or outside the picture, `TOO_SMALL` when the
 * crop is smaller than `width` x `height` on either side.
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
export async function renderImage<F extends RenderFormat>(
	input: ImageInput,
	options: RenderOptions<F>,
): Promise<RenderedImage<F>> {
	const { width, height, quality, maxBytes, maxPixels } = checkOptions(options);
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
	return limit(async () => {
		signal?.throwIfAborted();
		const image = await readDimensions(bytes, format, maxPixels);
		signal?.throwIfAborted();
		if (crop !== undefined) assertRectFits(crop, image);
		const kept = crop ?? image;
		if (kept.width < width || kept.height < height) {
			throw new ImageError(
				'TOO_SMALL',
				'dimensions',
				`the ${crop ? 'crop' : 'image'} is ${kept.width}x${kept.height}, under the ${width}x${height} asked for`,
			);
		}
		const target = { width, height };
		const encoding = { format: options.format, quality, maxPixels };
		let out: Uint8Array;
		if (crop === undefined || coversImage(crop, image)) {
			out = await encode(bytes, format, target, { ...encoding, upright: true });
		} else {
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
		}
		signal?.throwIfAborted();
		return {
			source: { format, ...image },
			bytes: out,
			width,
			height,
			contentType: RENDER_CONTENT_TYPES[options.format],
		};
	});
}
