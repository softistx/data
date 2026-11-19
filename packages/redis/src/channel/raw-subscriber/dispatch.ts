import { type RawContext, report } from './context';

/** The listener of one generation: inert once a restore made a newer one. */
export function listen(context: RawContext, own: number) {
	return (raw: string, name: string): void => {
		if (own === context.generation) dispatch(context, name, raw);
	};
}

/** Hands `raw` to every handler of `name`; a throw or a rejection goes to `onError`. */
function dispatch(context: RawContext, name: string, raw: string): void {
	const failed = (error: unknown) =>
		report(context, error, { channel: name, raw });
	for (const handler of [...(context.handlers.get(name) ?? [])]) {
		try {
			const result: unknown = handler(raw);
			if (result instanceof Promise) result.then(undefined, failed);
		} catch (error) {
			failed(error);
		}
	}
}
