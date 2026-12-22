import type { AggregateOptions, ClientSession, Document } from 'mongodb';
import type { CollectionContext } from '../context';

/**
 * The driver's `aggregate` of a session-bound collection: it runs in that
 * session unless the call gives one of its own. Every other option, and the
 * cursor it returns, are the driver's; `raw.aggregate` is left untouched.
 */
export function boundAggregate(ctx: CollectionContext, session: ClientSession) {
	return <R extends Document = Document>(
		pipeline?: Document[],
		options?: AggregateOptions,
	) =>
		ctx.collection.aggregate<R>(pipeline, {
			...options,
			session: options?.session ?? session,
		});
}
