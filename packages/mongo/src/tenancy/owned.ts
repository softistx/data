import type { AnyCollectionDefinition } from '../definition/define-collection';
import { type ObjectIdField, objectId } from '../definition/fields';

/** The field `scoped` binds to when none is named. */
export const DEFAULT_TENANT_FIELD = 'tenantId';

/**
 * The field every tenant-owned collection declares in its schema:
 * `schema: z.object({ _id: id(), ...tenantField, ... })`.
 */
export const tenantField = { tenantId: objectId() };

/** The same field under a name of the application's choosing. */
export function tenantFieldOf<const K extends string>(
	name: K,
): { [P in K]: ObjectIdField } {
	return { [name]: objectId() } as { [P in K]: ObjectIdField };
}

/**
 * Whether a definition declares the tenant field (default `tenantId`): it is
 * then tenant-owned and read through `scoped()`. It reads `schema.shape`, so a
 * definition whose schema has none (a wrapped or non-object schema) is
 * reported as not owned: a guard spec should check every definition has one.
 */
export function isTenantOwned(
	definition: AnyCollectionDefinition,
	field: string = DEFAULT_TENANT_FIELD,
): boolean {
	const shape = (definition.schema as { shape?: object }).shape;
	return shape !== undefined && field in shape;
}

/** The tenant-owned definitions of a set of definitions. */
export function tenantOwned<D extends AnyCollectionDefinition>(
	definitions: Record<string, D>,
	field: string = DEFAULT_TENANT_FIELD,
): D[] {
	return Object.values(definitions).filter((d) => isTenantOwned(d, field));
}
