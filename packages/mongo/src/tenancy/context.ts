import type { ObjectId } from 'mongodb';
import type { TypedCollection } from '../collection/types';

/** What a scoped call needs: the collection and the tenant it is bound to. */
export interface TenantContext<Def> {
	readonly c: TypedCollection<Def>;
	/** The collection's name, for messages. */
	readonly name: string;
	/** The tenant field of the schema. */
	readonly field: string;
	readonly tenantId: ObjectId;
}
