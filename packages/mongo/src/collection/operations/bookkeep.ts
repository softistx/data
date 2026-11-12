import { coerceFields } from '../coerce';
import { type CollectionContext, run } from '../context';
import { coerced, isRecord } from '../filters';
import { refuseFixed, refuseId } from '../stamp-writes';

/**
 * The write of `updateMany` with `withDeleted`: bookkeeping on documents a soft
 * delete archived, such as who carried a link. It matches archived documents
 * too, takes `$addToSet` and `$pull` only, so a stale write cannot overwrite
 * what an archive carried, and stamps nothing: no `updatedAt`, no `updatedBy`,
 * no version raised. The caller has checked the filter.
 */
export async function bookkeep(
	ctx: CollectionContext,
	filter: unknown,
	patch: unknown,
): Promise<number> {
	if (!isRecord(patch)) {
		throw new TypeError(
			`updateMany on "${ctx.name}": expected MongoDB's operators, not ${
				patch === null
					? 'null'
					: Array.isArray(patch)
						? 'an array'
						: typeof patch
			}`,
		);
	}
	refuseId(ctx, 'updateMany', patch);
	const operators = Object.keys(patch);
	if (
		operators.length === 0 ||
		operators.some((op) => op !== '$addToSet' && op !== '$pull')
	) {
		throw new TypeError(
			`updateMany on "${ctx.name}" with withDeleted takes $addToSet and $pull only`,
		);
	}
	refuseFixed(ctx, 'updateMany', patch);
	const update = ctx.coerces ? coerceFields(ctx.kinds, patch) : { ...patch };
	return run(ctx, async () => {
		const result = await ctx.collection.updateMany(
			coerced(ctx, filter),
			update,
			{ ...ctx.sessionOption },
		);
		return result.modifiedCount;
	});
}
