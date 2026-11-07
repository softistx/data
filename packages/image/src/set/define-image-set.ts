import { processImage } from '../process/process';
import { createLimit } from './limit';
import {
	contentTypeOf,
	type ImageFormat,
	type ImageSetOptions,
	resolveOptions,
} from './options';
import { assertBunImage } from './runtime';
import type { ImageSet, ProcessedImage } from './types';

/**
 * An image set: what to make of an upload, defined once.
 *
 * ```ts
 * const avatars = defineImageSet({ sizes: [256, 64] });
 * const { variants } = await avatars.process(await request.blob());
 * ```
 *
 * The set's type follows `options.format`: `defineImageSet()` is an
 * `ImageSet<'webp'>`, `defineImageSet({ format: 'png' })` an `ImageSet<'png'>`.
 *
 * Throws a `TypeError` on a Bun older than 1.4.1, where `Bun.Image` is missing.
 * Invalid options throw a `TypeError` here, naming the option.
 */
export function defineImageSet<F extends ImageFormat = 'webp'>(
	options: ImageSetOptions & { format?: F } = {},
): ImageSet<F> {
	assertBunImage(typeof Bun === 'undefined' ? undefined : Bun);
	const resolved = resolveOptions(options);
	const limit = createLimit(resolved.concurrency);
	// `resolveOptions` checked the format at runtime, and it is `F` (or
	// `'webp'` when absent, `F`'s default): the casts only restate that.
	const format = resolved.format as F;
	return {
		sizes: resolved.sizes,
		format,
		contentType: contentTypeOf(format),
		process: (input, processOptions = {}) =>
			processImage(input, processOptions, resolved, limit) as Promise<
				ProcessedImage<F>
			>,
	};
}
