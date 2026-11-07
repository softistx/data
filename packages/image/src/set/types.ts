import type { ImageInput } from '../input/read-input';
import type { SniffedFormat } from '../input/sniff';
import type { ImageContentType, ImageFormat } from './options';

export type { ImageContentType } from './options';

/**
 * A square to keep, in pixels of the **auto-oriented** image: the picture as
 * a person sees it, after EXIF rotation. `(x, y)` is its top-left corner.
 *
 * Only a JPEG's EXIF orientation is applied (measured on Bun 1.4.3): the
 * orientation of a PNG (`eXIf`) or of a WebP (`EXIF`) is ignored, so for those
 * the frame is the stored one.
 */
export type CropBox = { x: number; y: number; size: number };

export type ProcessOptions = {
	/** The square to keep. Default: the centred square of the short side. */
	crop?: CropBox;
};

/** One output: a square WebP, or PNG with `format: 'png'`. */
export type ImageVariant<F extends ImageFormat = ImageFormat> = {
	/** The side asked for in `sizes`; `width` and `height` equal it. */
	size: number;
	width: number;
	height: number;
	/** The set's `contentType`. */
	contentType: ImageContentType<F>;
	bytes: Uint8Array;
};

export type ProcessedImage<F extends ImageFormat = ImageFormat> = {
	/** The upload as read: its format and its oriented size. */
	source: { format: SniffedFormat; width: number; height: number };
	/** One per size, in the order of `sizes`. */
	variants: ImageVariant<F>[];
};

/**
 * An image set; `F` is its format, inferred by `defineImageSet` from
 * `options.format` (`'webp'` when absent). `ImageSet` alone takes any set.
 */
export type ImageSet<F extends ImageFormat = ImageFormat> = {
	/** The sides this set produces, in the order of `process`'s variants. */
	readonly sizes: readonly number[];
	/** The variants' format, also the extension to put in a key. */
	readonly format: F;
	/** The variants' content type: `image/webp` or `image/png`. */
	readonly contentType: ImageContentType<F>;
	/**
	 * Checks, crops, resizes and re-encodes an upload to the set's format, with every
	 * metadata stripped. Refusals are `ImageError`; a `crop` that is not
	 * whole numbers or does not fit the image is an `ImageError` (`INVALID_CROP`).
	 */
	process(
		input: ImageInput,
		options?: ProcessOptions,
	): Promise<ProcessedImage<F>>;
};
