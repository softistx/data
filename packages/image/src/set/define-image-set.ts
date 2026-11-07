import { processImage } from '../process/process';
import { createLimit } from './limit';
import {
	contentTypeOf,
	type ImageFormat,
	type ImageSetOptions,
	resolveOptions,
} from './options';
import { assertBunImage } from './runtime';
import type { ImageSet } from './types';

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
export function defineImageSet(
	options?: ImageSetOptions & { format?: 'webp' },
): ImageSet<'webp'>;
export function defineImageSet<F extends ImageFormat>(
	options: ImageSetOptions & { format: F },
): ImageSet<F>;
/** Options whose format is only known as `ImageFormat`: a set of either. */
export function defineImageSet(options?: ImageSetOptions): ImageSet;
export function defineImageSet(options: ImageSetOptions = {}): ImageSet {
	assertBunImage(typeof Bun === 'undefined' ? undefined : Bun);
	const resolved = resolveOptions(options);
	const limit = createLimit(resolved.concurrency);
	// The overloads tie the set's type to `options.format`, which
	// `resolveOptions` checked: no type argument can name another format,
	// since only the overload that takes `F` from a given `format` is generic.
	const format = resolved.format;
	return {
		sizes: resolved.sizes,
		format,
		contentType: contentTypeOf(format),
		process: (input, processOptions = {}) =>
			processImage(input, processOptions, resolved, limit),
	};
}
