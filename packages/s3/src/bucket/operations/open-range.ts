import { S3Error } from '../../errors/s3-error';
import { type BucketContext, callOf } from '../context';
import { shapeOf } from '../shape';

const isOffset = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The `Range` header for a range, after refusing one that is not whole numbers. */
export function rangeHeader<P>(
	context: BucketContext<P>,
	key: string,
	range: unknown,
): string {
	const bad = (what: string) =>
		new S3Error(
			'WRONG_OPTION',
			key,
			`range is { start, end? } with 0 <= start < end, or { suffix } with ` +
				`suffix >= 1, as whole numbers; ${what} (${callOf(context, 'open')})`,
		);
	if (typeof range !== 'object' || range === null || Array.isArray(range)) {
		throw bad(`got ${shapeOf(range)}`);
	}
	const { start, end, suffix } = range as {
		start?: unknown;
		end?: unknown;
		suffix?: unknown;
	};
	if (suffix !== undefined) {
		if (start !== undefined || end !== undefined) {
			throw bad('got a suffix together with a start or an end');
		}
		if (!isOffset(suffix) || suffix < 1) {
			throw bad(`got suffix ${shapeOf(suffix)}`);
		}
		return `bytes=-${suffix}`;
	}
	if (
		!isOffset(start) ||
		(end !== undefined && (!isOffset(end) || end <= start))
	) {
		throw bad(`got start ${shapeOf(start)}, end ${shapeOf(end)}`);
	}
	return `bytes=${start}-${end === undefined ? '' : end - 1}`;
}

/** `bytes a-b/total` to its three numbers, or `undefined`. */
export function parseContentRange(header: string | null) {
	const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header ?? '');
	if (!match) return undefined;
	return {
		first: Number(match[1]),
		last: Number(match[2]),
		total: Number(match[3]),
	};
}
