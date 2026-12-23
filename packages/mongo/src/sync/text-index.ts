/**
 * A text index is not read back as it was sent: its text fields leave the key
 * for `weights`, and `_fts` / `_ftsx` take their place, between the prefix and
 * the suffix keys. Both sides are brought to that form before being compared.
 */

type Fields = Record<string, unknown>;

/** What MongoDB fills a text index in with when the definition says nothing. */
export const TEXT_DEFAULTS: Record<string, unknown> = {
	default_language: 'english',
	language_override: 'language',
};

/** A field of the text part, as a definition writes it (`_fts` as read back). */
const isText = ([field, direction]: [string, unknown]) =>
	direction === 'text' && field !== '_fts';

/**
 * The key and weights the server would report, or `undefined` for a key that
 * is not a text index's. A key read back from the server is left as it is.
 */
export function textShape(
	key: Fields,
	weights: unknown,
): { key: Fields; weights: Fields } | undefined {
	const entries = Object.entries(key);
	const first = entries.findIndex(isText);
	const fields = entries.filter(isText).map(([field]) => field);
	const given = { ...(weights as Fields | undefined) };
	if (first === -1) {
		return key['_fts'] === 'text' ? { key, weights: given } : undefined;
	}
	// MongoDB refuses text fields that are not next to each other. Left as
	// written, the key matches nothing and the refusal reaches the caller.
	if (!entries.slice(first, first + fields.length).every(isText)) {
		return undefined;
	}
	entries.splice(first, fields.length, ['_fts', 'text'], ['_ftsx', 1]);
	// Every text field weighs 1 unless told otherwise, and a field named in
	// `weights` alone is indexed too. The server sorts them: order is nothing.
	return {
		key: Object.fromEntries(entries),
		weights: {
			...Object.fromEntries(fields.map((field) => [field, 1])),
			...given,
		},
	};
}
