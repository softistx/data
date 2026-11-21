import type { AggregateOptions } from 'mongodb';
import { WriteStageError } from '../../errors/write-stage-error';
import { type CollectionContext, run } from '../context';
import { type Fields, live } from '../filters';
import type { AggregateReadOptions } from './types';

const WRITE_STAGES = new Set(['$out', '$merge']);
const OPTION_KEYS = new Set([
	'withDeleted',
	'allowDiskUse',
	'maxTimeMS',
	'collation',
	'hint',
	'comment',
]);
const OPAQUE = '(opaque)';

/**
 * A plain object or array: the only shapes whose keys this walk can read as
 * they will be serialized. A `Map`, a class instance or anything with a
 * `toBSON` is written by the driver as something else, so a `$out` could
 * hide in it.
 */
function plain(value: unknown): value is Fields {
	if (typeof value !== 'object' || value === null) return false;
	const proto = Object.getPrototypeOf(value);
	const shape = Array.isArray(value)
		? proto === Array.prototype
		: proto === Object.prototype || proto === null;
	return shape && typeof (value as { toBSON?: unknown }).toBSON !== 'function';
}

function opaque(ctx: CollectionContext, path: string): never {
	throw new WriteStageError(
		`aggregateRead on "${ctx.name}" reads only plain objects and arrays along its stages: the value at ${path} is a Map, a class instance or has toBSON, which the driver could write as a stage`,
		{ collection: ctx.name, stage: OPAQUE, path },
	);
}

/**
 * The pipeline as plain copies, each read once, with `$out` and `$merge`
 * refused in the places a pipeline can hide another: `$facet`'s branches and
 * the `pipeline` of `$lookup` and `$unionWith`. What is sent is the copy
 * that was checked. Other stages' arguments are expressions, not stages,
 * and are passed as they are. Paths and messages give positions, never a
 * name or a value the caller chose.
 */
function checked(
	ctx: CollectionContext,
	pipeline: unknown,
	path: string,
	top: boolean,
): Fields[] {
	if (!plain(pipeline) || !Array.isArray(pipeline)) return opaque(ctx, path);
	return pipeline.map((given: unknown, index) => {
		const here = `${path}[${index}]`;
		if (!plain(given)) return opaque(ctx, here);
		const stage: Fields = { ...given };
		for (const name of Object.keys(stage)) {
			if (WRITE_STAGES.has(name)) {
				throw new WriteStageError(
					`aggregateRead on "${ctx.name}" is read-only: ${name} at ${here} writes. Use the driver's aggregate (raw) for a pipeline that writes`,
					{ collection: ctx.name, stage: name, path: here },
				);
			}
			if (top && name === '$changeStream') {
				throw new TypeError(
					`aggregateRead on "${ctx.name}": $changeStream at ${here} never ends. Use onChange`,
				);
			}
			const body = stage[name];
			if (name === '$facet') {
				if (!plain(body) || Array.isArray(body)) return opaque(ctx, here);
				// No prototype: a branch named `__proto__` (from JSON.parse) stays a key.
				const branches: Fields = Object.create(null);
				Object.keys(body).forEach((branch, position) => {
					branches[branch] = checked(
						ctx,
						body[branch],
						`${here}.$facet{${position}}`,
						false,
					);
				});
				stage[name] = branches;
			} else if (name === '$lookup' || name === '$unionWith') {
				if (typeof body === 'string' && name === '$unionWith') continue;
				if (!plain(body) || Array.isArray(body)) return opaque(ctx, here);
				const copy: Fields = { ...body };
				if (copy['pipeline'] !== undefined) {
					copy['pipeline'] = checked(
						ctx,
						copy['pipeline'],
						`${here}.${name}.pipeline`,
						false,
					);
				}
				stage[name] = copy;
			}
		}
		return stage;
	});
}

/** The driver's options from the documented keys alone, each only if given. */
function driverOptions(
	ctx: CollectionContext,
	opts: AggregateReadOptions,
): AggregateOptions {
	if (typeof opts !== 'object' || opts === null || Array.isArray(opts)) {
		throw new TypeError(
			`aggregateRead on "${ctx.name}": the options must be an object`,
		);
	}
	for (const key of Object.keys(opts)) {
		if (!OPTION_KEYS.has(key)) {
			throw new TypeError(
				`aggregateRead on "${ctx.name}": an option is not one of aggregateRead's (withDeleted, allowDiskUse, maxTimeMS, collation, hint, comment)`,
			);
		}
	}
	const driver: AggregateOptions = { ...ctx.sessionOption };
	if (opts.allowDiskUse !== undefined) driver.allowDiskUse = opts.allowDiskUse;
	if (opts.maxTimeMS !== undefined) driver.maxTimeMS = opts.maxTimeMS;
	if (opts.collation !== undefined) driver.collation = opts.collation;
	if (opts.hint !== undefined) driver.hint = opts.hint;
	if (opts.comment !== undefined) driver.comment = opts.comment;
	return driver;
}

/**
 * A read-only pipeline: soft-deleted documents of this collection left out
 * by a `$match` put first (unless `withDeleted`), `$out` and `$merge`
 * refused anywhere in it, run in the collection's session.
 */
export async function aggregateRead(
	ctx: CollectionContext,
	pipeline: readonly Fields[],
	opts: AggregateReadOptions = {},
): Promise<unknown[]> {
	if (!Array.isArray(pipeline)) {
		throw new TypeError(
			`aggregateRead on "${ctx.name}": the pipeline must be an array of stages`,
		);
	}
	const driver = driverOptions(ctx, opts);
	const stages = checked(ctx, pipeline, 'pipeline', true);
	const filter = live(ctx, opts.withDeleted);
	if (filter) stages.unshift({ $match: filter });
	return run(ctx, () => ctx.collection.aggregate(stages, driver).toArray());
}
