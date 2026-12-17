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

/**
 * The `format` of `renderImage`: one of the three, or `'same'` to keep the
 * upload's own (a HEIC, which is never written, becomes a JPEG).
 */
export type RenderFormatOption = RenderFormat | 'same';

/** The content type of each render format. */
export const RENDER_CONTENT_TYPES = Object.freeze({
	jpeg: 'image/jpeg',
	webp: 'image/webp',
	png: 'image/png',
} as const);

/** A rectangle to keep, in pixels of the auto-oriented picture. */
export type CropRect = Rect;

type CommonOptions<F extends RenderFormatOption> = {
	/** The rectangle to keep. Default: the whole (upright) picture. */
	crop?: CropRect;
	/** `'jpeg'`, `'webp'`, `'png'`, or `'same'` as the upload. */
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

/** Exactly `width` x `height`, stretched. The crop is never enlarged to it. */
export type FillSize = {
	fit?: 'fill';
	/** The output width, 1 to 8192. */
	width: number;
	/** The output height, 1 to 8192. */
	height: number;
	maxSide?: never;
};

/** The ratio kept, the long side capped, nothing enlarged. */
export type InsideSize =
	| {
			fit?: 'inside';
			/** The cap of the long side, 1 to 8192. */
			maxSide: number;
			width?: never;
			height?: never;
	  }
	| {
			fit: 'inside';
			maxSide?: never;
			/** The widest output, 1 to 8192. Default: no bound but 8192. */
			width?: number;
			/** The tallest output, 1 to 8192. Default: no bound but 8192. */
			height?: number;
	  };

export type RenderOptions<F extends RenderFormatOption = RenderFormatOption> =
	CommonOptions<F> & (FillSize | InsideSize);

export type RenderedImage<F extends RenderFormatOption = RenderFormatOption> = {
	/** The upload as read: its format and its oriented size. */
	source: { format: SniffedFormat; width: number; height: number };
	bytes: Uint8Array;
	width: number;
	height: number;
	contentType: F extends RenderFormat
		? (typeof RENDER_CONTENT_TYPES)[F]
		: (typeof RENDER_CONTENT_TYPES)[RenderFormat];
};

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_PIXELS = 25_000_000;
const DEFAULT_QUALITY = 80;
const MAX_SIDE = 8192;
const UNBOUNDED = Number.POSITIVE_INFINITY;

/** Calls of `renderImage` decode two at a time, like a set's default. */
const limit = createLimit(2);

function whole(name: string, value: unknown, min: number, max?: number) {
	if (!isWhole(value, min, max)) {
		const range = max === undefined ? `${min} or more` : `${min} to ${max}`;
		throw new ImageError(
			'INVALID_OPTIONS',
			'options',
			`${name} must be a whole number of ${range}, got ${String(value)}`,
		);
	}
	return value;
}

function optionRefusal(message: string): ImageError {
	return new ImageError('INVALID_OPTIONS', 'options', message);
}

type Size =
	| { fit: 'fill'; width: number; height: number }
	| { fit: 'inside'; width: number; height: number };

/** The size asked for. An unbounded side of `fit: 'inside'` is `Infinity`: it caps nothing. */
function checkSize(options: RenderOptions): Size {
	const { fit, width, height, maxSide } = options as {
		fit?: unknown;
		width?: number;
		height?: number;
		maxSide?: number;
	};
	if (fit !== undefined && fit !== 'fill' && fit !== 'inside') {
		throw new TypeError(`fit must be 'fill' or 'inside', got ${String(fit)}`);
	}
	if (maxSide !== undefined) {
		if (fit === 'fill') {
			throw optionRefusal("maxSide applies to fit: 'inside', not 'fill'");
		}
		if (width !== undefined || height !== undefined) {
			throw optionRefusal('maxSide cannot be set beside width or height');
		}
		const side = whole('maxSide', maxSide, 1, MAX_SIDE);
		return { fit: 'inside', width: side, height: side };
	}
	if (fit === 'inside') {
		return {
			fit,
			width:
				width === undefined ? UNBOUNDED : whole('width', width, 1, MAX_SIDE),
			height:
				height === undefined ? UNBOUNDED : whole('height', height, 1, MAX_SIDE),
		};
	}
	if (width === undefined || height === undefined) {
		throw optionRefusal(
			"fit: 'fill' needs a width and a height; use maxSide or fit: 'inside' to keep the ratio",
		);
	}
	return {
		fit: 'fill',
		width: whole('width', width, 1, MAX_SIDE),
		height: whole('height', height, 1, MAX_SIDE),
	};
}

function checkOptions(options: RenderOptions) {
	const { format } = options;
	if (
		format !== 'jpeg' &&
		format !== 'webp' &&
		format !== 'png' &&
		format !== 'same'
	) {
		throw new TypeError(
			`format must be 'jpeg', 'webp', 'png' or 'same', got ${String(format)}`,
		);
	}
	if (format === 'png' && options.quality !== undefined) {
		throw new TypeError(
			'quality applies to JPEG and WebP only: a PNG is always lossless',
		);
	}
	return {
		size: checkSize(options),
		quality: whole('quality', options.quality ?? DEFAULT_QUALITY, 1, 100),
		maxBytes: whole('maxBytes', options.maxBytes ?? DEFAULT_MAX_BYTES, 1),
		maxPixels: whole('maxPixels', options.maxPixels ?? DEFAULT_MAX_PIXELS, 1),
	};
}

/** `'same'` as the upload's format; a HEIC is never written, so it becomes a JPEG. */
function outputFormat(
	format: RenderFormatOption,
	source: SniffedFormat,
): RenderFormat {
	if (format !== 'same') return format;
	return source === 'heic' ? 'jpeg' : source;
}

/**
 * The size of an inside render: the kept area scaled down into the box,
 * never up, each side at least 1 pixel. A side over 8192 is refused.
 */
function insideTarget(kept: Dimensions, box: Dimensions): Dimensions {
	const scale = Math.min(1, box.width / kept.width, box.height / kept.height);
	const side = (value: number) => Math.max(1, Math.round(value * scale));
	const target = { width: side(kept.width), height: side(kept.height) };
	if (target.width > MAX_SIDE || target.height > MAX_SIDE) {
		throw new ImageError(
			'TOO_LARGE',
			'dimensions',
			`the picture would be ${target.width}x${target.height}, over ${MAX_SIDE} on a side; cap it with maxSide`,
		);
	}
	return target;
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
		const written = outputFormat(options.format, format);
		const encoding = { format: written, quality, maxPixels };
		// Always through the clean PNG: Bun alone carries an ICC profile into its
		// output, and `cropToPng` is what drops it (see `docs/guide/processing.md`).
		const png = await cropToPng(
			bytes,
			format,
			image,
			crop ?? { x: 0, y: 0, ...image },
			target,
			maxPixels,
		);
		signal?.throwIfAborted();
		const out = await encode(png, 'png', target, {
			...encoding,
			upright: false,
		});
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
