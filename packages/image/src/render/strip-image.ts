import type { ImageInput } from '../input/read-input';
import {
	type RenderedImage,
	type RenderFormatOption,
	type RenderOptions,
	renderImage,
} from './render-image';

export type StripOptions<F extends RenderFormatOption = 'same'> = {
	/** Default `'same'`: the upload's own format (a HEIC becomes a JPEG). */
	format?: F;
	/** JPEG or WebP quality, 1 to 100. Default 80. Refused with `png`. */
	quality?: number;
	/** The upload's byte limit. Default 5 MiB. */
	maxBytes?: number;
	/** The most pixels the upload may claim. Default 25 000 000. */
	maxPixels?: number;
	/** Aborts the call: it rejects with the signal's reason. */
	signal?: AbortSignal;
};

/**
 * The picture re-encoded at its own size, upright, with every metadata block
 * dropped (EXIF, GPS, XMP, ICC, IPTC, comments, PNG text chunks, trailing
 * bytes). A shortcut for `renderImage(input, { fit: 'inside', format: 'same' })`:
 * same limits and refusals, and a side over 8192 pixels is `TOO_LARGE`
 * (`dimensions`); use `renderImage` with `maxSide` to cap it instead.
 *
 * ```ts
 * const { bytes, contentType } = await stripImage(await request.blob());
 * ```
 */
export function stripImage<F extends RenderFormatOption = 'same'>(
	input: ImageInput,
	options: StripOptions<F> = {},
): Promise<RenderedImage<F>> {
	const render: RenderOptions<F> = {
		...options,
		fit: 'inside',
		format: (options.format ?? 'same') as F,
	};
	return renderImage(input, render);
}
