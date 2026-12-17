import { ImageError } from '../errors/image-error';
import type { SniffedFormat } from '../input/sniff';
import type { Rect } from '../process/geometry';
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

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_PIXELS = 25_000_000;
const DEFAULT_QUALITY = 80;
export const MAX_SIDE = 8192;
const UNBOUNDED = Number.POSITIVE_INFINITY;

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

export type Size =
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

export function checkOptions(options: RenderOptions) {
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
	if (format === 'png') refuseQuality(options.quality);
	return {
		size: checkSize(options),
		quality: whole('quality', options.quality ?? DEFAULT_QUALITY, 1, 100),
		maxBytes: whole('maxBytes', options.maxBytes ?? DEFAULT_MAX_BYTES, 1),
		maxPixels: whole('maxPixels', options.maxPixels ?? DEFAULT_MAX_PIXELS, 1),
	};
}

/** A PNG is lossless: a `quality` beside it is a mistake of the caller. */
export function refuseQuality(quality: number | undefined): void {
	if (quality !== undefined) {
		throw new TypeError(
			'quality applies to JPEG and WebP only: a PNG is always lossless',
		);
	}
}

/** `'same'` as the upload's format; a HEIC is never written, so it becomes a JPEG. */
export function outputFormat(
	format: RenderFormatOption,
	source: SniffedFormat,
): RenderFormat {
	if (format !== 'same') return format;
	return source === 'heic' ? 'jpeg' : source;
}
