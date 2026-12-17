import { ImageError } from '../errors/image-error';
import type { Dimensions } from '../process/geometry';
import { MAX_SIDE } from './options';

/**
 * The size of an inside render: the kept area scaled down into the box,
 * never up, each side at least 1 pixel. A side over 8192 is refused.
 */
export function insideTarget(kept: Dimensions, box: Dimensions): Dimensions {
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
