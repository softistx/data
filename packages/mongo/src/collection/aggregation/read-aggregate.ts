import { WriteStageError } from '../../errors/data-error';
import { type CollectionContext, run } from '../context';
import { type Fields, isRecord, live } from '../filters';

const WRITE_STAGES = new Set(['$out', '$merge']);

export interface AggregateReadRuntime {
	withDeleted?: boolean;
	allowDiskUse?: boolean;
	maxTimeMS?: number;
	collation?: object;
	hint?: string | Fields;
	comment?: string;
}

/**
 * Throws on the first `$out` or `$merge` in a pipeline, looking where a
 * pipeline can hide another: `$facet`'s branches, `$lookup`'s `pipeline`,
 * `$unionWith`'s `pipeline`. Other stages' arguments are expressions, not
 * stages, and are not read.
 */
function refuseWrites(
	ctx: CollectionContext,
	pipeline: unknown,
	path: string,
): void {
	if (!Array.isArray(pipeline)) return;
	pipeline.forEach((stage, index) => {
		if (!isRecord(stage)) return;
		const here = `${path}[${index}]`;
		for (const [name, body] of Object.entries(stage)) {
			if (WRITE_STAGES.has(name)) {
				throw new WriteStageError(
					`aggregateRead on "${ctx.name}" is read-only: ${name} at ${here} writes. Use the driver's aggregate (raw) for a pipeline that writes`,
					{ collection: ctx.name, stage: name, path: here },
				);
			}
			if (name === '$facet' && isRecord(body)) {
				for (const [branch, sub] of Object.entries(body)) {
					refuseWrites(ctx, sub, `${here}.$facet.${branch}`);
				}
			} else if (
				(name === '$lookup' || name === '$unionWith') &&
				isRecord(body)
			) {
				refuseWrites(ctx, body['pipeline'], `${here}.${name}.pipeline`);
			}
		}
	});
}

/**
 * A read-only pipeline: soft-deleted documents left out by a `$match` put
 * first (unless `withDeleted`), `$out` and `$merge` refused anywhere in it,
 * run in the collection's session.
 */
export async function aggregateRead(
	ctx: CollectionContext,
	pipeline: readonly Fields[],
	opts: AggregateReadRuntime = {},
): Promise<unknown[]> {
	if (!Array.isArray(pipeline)) {
		throw new TypeError(
			`aggregateRead on "${ctx.name}": the pipeline must be an array of stages`,
		);
	}
	refuseWrites(ctx, pipeline, 'pipeline');
	const { withDeleted, ...driver } = opts;
	const filter = live(ctx, withDeleted);
	const stages = filter ? [{ $match: filter }, ...pipeline] : [...pipeline];
	return run(ctx, () =>
		ctx.collection
			.aggregate(stages, { ...driver, ...ctx.sessionOption } as never)
			.toArray(),
	);
}
