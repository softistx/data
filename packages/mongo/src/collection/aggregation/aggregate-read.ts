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
/**
 * The stages that must open a pipeline: mongot answers them, and a `$match`
 * in front of one is refused by the server. The soft-delete filter goes right
 * after them instead.
 */
const SEARCH_FIRST = new Set([
	'$search',
	'$vectorSearch',
	'$scoreFusion',
	'$rankFusion',
]);
/** The stages that hold named sub-pipelines, as `$facet` does. */
const FUSION_STAGES = new Set(['$scoreFusion', '$rankFusion']);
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
			} else if (FUSION_STAGES.has(name)) {
				stage[name] = checkedFusion(ctx, body, here, name);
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

/**
 * `$scoreFusion` and `$rankFusion` run named sub-pipelines under
 * `input.pipelines`: each is walked like a `$facet` branch, so a write stage
 * cannot hide in one. The rest of the stage is an expression and is passed as
 * it is.
 */
function checkedFusion(
	ctx: CollectionContext,
	body: unknown,
	here: string,
	name: string,
): unknown {
	if (!plain(body) || Array.isArray(body)) return opaque(ctx, here);
	const input = body['input'];
	if (input === undefined) return body;
	if (!plain(input) || Array.isArray(input)) return opaque(ctx, here);
	const pipelines = input['pipelines'];
	if (pipelines === undefined) return body;
	if (!plain(pipelines) || Array.isArray(pipelines)) return opaque(ctx, here);
	const branches: Fields = Object.create(null);
	Object.keys(pipelines).forEach((branch, position) => {
		branches[branch] = checked(
			ctx,
			pipelines[branch],
			`${here}.${name}{${position}}`,
			false,
		);
	});
	return { ...body, input: { ...input, pipelines: branches } };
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
 * by a `$match` put first (unless `withDeleted`) — right after a leading
 * `$search`, `$vectorSearch`, `$scoreFusion` or `$rankFusion`, which must open
 * the pipeline — `$out` and `$merge`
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
	if (filter) {
		// A search stage has to come first, so the filter follows it: the
		// documents it returns are filtered, never the ones it searches.
		const first = Object.keys(stages[0] ?? {});
		const at = first.length === 1 && SEARCH_FIRST.has(first[0] as string);
		stages.splice(at ? 1 : 0, 0, { $match: filter });
	}
	return run(ctx, () => ctx.collection.aggregate(stages, driver).toArray());
}
