import type {
	CountOptions,
	CursorPaginateOptions,
	FilterOf,
	FindFirstOptions,
	FindManyOptions,
	ReadOptions,
} from '../collection/types';
import type { IdOf, ReadDocumentOf } from '../definition/define-collection';
import { NotFoundError } from '../errors/data-error';
import type { CursorPage } from '../pagination/page';
import type { TenantContext } from './context';

/** A filter with the tenant set over whatever the caller wrote. */
export function within<Def>(
	ctx: TenantContext<Def>,
	filter: FilterOf<Def> = {} as FilterOf<Def>,
): FilterOf<Def> {
	return { ...filter, [ctx.field]: ctx.tenantId } as FilterOf<Def>;
}

const byId = <Def>(ctx: TenantContext<Def>, id: IdOf<Def> | string) =>
	within(ctx, { _id: id } as unknown as FilterOf<Def>);

export function findById<Def>(
	ctx: TenantContext<Def>,
	id: IdOf<Def> | string,
	options?: ReadOptions,
): Promise<ReadDocumentOf<Def> | undefined> {
	return ctx.c.findFirst(byId(ctx, id), options);
}

/**
 * The document `id` names, in this tenant, or a `NotFoundError`. A write by id
 * checks the tenant first, since the collection's own by-id writes do not
 * filter; `method` is the call that asked.
 */
export async function owned<Def>(
	ctx: TenantContext<Def>,
	method: string,
	id: IdOf<Def> | string,
	options?: ReadOptions,
): Promise<ReadDocumentOf<Def>> {
	const found = await findById(ctx, id, options);
	if (!found) {
		throw new NotFoundError(
			`${method} on "${ctx.name}": no document ${String(id)} in this tenant`,
			{ collection: ctx.name, id },
		);
	}
	return found;
}

export const getById = <Def>(
	ctx: TenantContext<Def>,
	id: IdOf<Def> | string,
	options?: ReadOptions,
) => owned(ctx, 'getById', id, options);

export const findFirst = <Def>(
	ctx: TenantContext<Def>,
	filter?: FilterOf<Def>,
	options?: FindFirstOptions<Def>,
) => ctx.c.findFirst(within(ctx, filter), options);

export const findMany = <Def>(
	ctx: TenantContext<Def>,
	options: FindManyOptions<Def> = {},
) => ctx.c.findMany({ ...options, filter: within(ctx, options.filter) });

export const count = <Def>(
	ctx: TenantContext<Def>,
	filter?: FilterOf<Def>,
	options?: CountOptions,
) => ctx.c.count(within(ctx, filter), options);

export const exists = <Def>(
	ctx: TenantContext<Def>,
	filter: FilterOf<Def>,
	options?: ReadOptions,
) => ctx.c.exists(within(ctx, filter), options);

/** The cursor is bound to the tenant: another tenant's is an `InvalidCursorError`. */
export const paginateByCursor = <Def>(
	ctx: TenantContext<Def>,
	options: CursorPaginateOptions<Def> = {},
): Promise<CursorPage<ReadDocumentOf<Def>>> =>
	ctx.c.paginateByCursor({
		...options,
		filter: within(ctx, options.filter),
		scope: String(ctx.tenantId),
	});
