import { type Fields, isRecord } from './filters';

/** Operators that take a field away rather than give it a value. */
const REMOVING = new Set(['$unset', '$rename']);

const head = (path: string) => path.split('.')[0] as string;

export interface Touched {
	/** Every top-level field the patch writes, through an operator or not. */
	written: Set<string>;
	/** The ones it removes or renames away. */
	removed: Set<string>;
}

/**
 * What a patch touches. `$rename` writes the field it names as a value as
 * well as the one it names as a key.
 */
export function touchedBy(patch: Fields): Touched {
	const written = new Set<string>();
	const removed = new Set<string>();
	for (const [key, value] of Object.entries(patch)) {
		if (!key.startsWith('$') || !isRecord(value)) {
			written.add(head(key));
			continue;
		}
		for (const [path, target] of Object.entries(value)) {
			written.add(head(path));
			if (REMOVING.has(key)) removed.add(head(path));
			if (key === '$rename') {
				written.add(head(String(target)));
				removed.add(head(String(target)));
			}
		}
	}
	return { written, removed };
}
