import { ImageError } from '../errors/image-error';
import type { CropBox } from '../set/types';
import { isWhole } from '../set/whole';

/** The size of an image, in pixels. */
export type Dimensions = { width: number; height: number };

/**
 * How much to shrink before cropping: enough that the crop keeps twice the
 * largest variant (so the last resize still has pixels to average), never
 * more than 1, since a source is never enlarged.
 */
export function shrinkScale(cropSide: number, largestSize: number): number {
	return Math.min(1, (2 * largestSize) / cropSide);
}

/** The size the shrunk image has: at least one pixel on each side. */
export function scaledDimensions(
	{ width, height }: Dimensions,
	scale: number,
): Dimensions {
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	};
}

/** The square of side `min(width, height)` in the middle of the image. */
export function centredCrop({ width, height }: Dimensions): CropBox {
	const size = Math.min(width, height);
	return {
		x: Math.floor((width - size) / 2),
		y: Math.floor((height - size) / 2),
		size,
	};
}

/**
 * Refuses a crop that is not three whole non-negative numbers, as an
 * `ImageError` (`INVALID_CROP`): the crop can come from a request.
 */
export function assertCropShape(crop: CropBox): void {
	if (
		typeof crop !== 'object' ||
		crop === null ||
		![crop.x, crop.y, crop.size].every((value) => isWhole(value))
	) {
		throw new ImageError(
			'INVALID_CROP',
			'crop',
			'a crop is { x, y, size }, three whole numbers of 0 or more',
		);
	}
}

/** Refuses a crop that is not inside the (oriented) image (`INVALID_CROP`). */
export function assertCropFits(crop: CropBox, image: Dimensions): void {
	if (
		crop.size < 1 ||
		crop.x + crop.size > image.width ||
		crop.y + crop.size > image.height
	) {
		throw new ImageError(
			'INVALID_CROP',
			'crop',
			`a ${crop.size}px crop at (${crop.x}, ${crop.y}) does not fit the ${image.width}x${image.height} image`,
		);
	}
}

/**
 * The crop in the shrunk image's pixels: each number rounded, then clamped so
 * the square stays inside it (rounding can overshoot an edge by a pixel).
 */
export function scaleCrop(
	crop: CropBox,
	scale: number,
	shrunk: Dimensions,
): CropBox {
	const size = Math.max(
		1,
		Math.min(Math.round(crop.size * scale), shrunk.width, shrunk.height),
	);
	const clamp = (value: number, room: number) =>
		Math.max(0, Math.min(Math.round(value * scale), room - size));
	return {
		x: clamp(crop.x, shrunk.width),
		y: clamp(crop.y, shrunk.height),
		size,
	};
}

/** A rectangle to keep: `(x, y)` is its top-left corner, in pixels. */
export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Refuses a rectangle that is not four whole numbers (`x`, `y` of 0 or more,
 * `width`, `height` of 1 or more) or does not fit the (oriented) image, as an
 * `ImageError` (`INVALID_CROP`): the crop can come from a request.
 */
export function assertRectFits(crop: Rect, image: Dimensions): void {
	const ok =
		typeof crop === 'object' &&
		crop !== null &&
		isWhole(crop.x) &&
		isWhole(crop.y) &&
		isWhole(crop.width, 1) &&
		isWhole(crop.height, 1);
	if (!ok) {
		throw new ImageError(
			'INVALID_CROP',
			'crop',
			'a crop is { x, y, width, height }, whole numbers: x and y of 0 or more, width and height of 1 or more',
		);
	}
	if (
		crop.x + crop.width > image.width ||
		crop.y + crop.height > image.height
	) {
		throw new ImageError(
			'INVALID_CROP',
			'crop',
			`a ${crop.width}x${crop.height} crop at (${crop.x}, ${crop.y}) does not fit the ${image.width}x${image.height} image`,
		);
	}
}

/**
 * How much to shrink before cropping a rectangle: enough that the crop keeps
 * twice the target on both sides, never more than 1.
 */
export function shrinkScaleFor(crop: Dimensions, target: Dimensions): number {
	return Math.min(
		1,
		Math.max(
			(2 * target.width) / crop.width,
			(2 * target.height) / crop.height,
		),
	);
}

/** The rectangle in the shrunk image's pixels, rounded and clamped inside it. */
export function scaleRect(crop: Rect, scale: number, shrunk: Dimensions): Rect {
	const size = (value: number, room: number) =>
		Math.max(1, Math.min(Math.round(value * scale), room));
	const width = size(crop.width, shrunk.width);
	const height = size(crop.height, shrunk.height);
	const place = (value: number, room: number) =>
		Math.max(0, Math.min(Math.round(value * scale), room));
	return {
		x: place(crop.x, shrunk.width - width),
		y: place(crop.y, shrunk.height - height),
		width,
		height,
	};
}
