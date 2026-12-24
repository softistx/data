/**
 * The text of the pages, one after the other, within a budget of UTF-8 bytes.
 *
 * White space and page breaks are held until something visible follows them,
 * so a document without text collects nothing and no text ends on a separator.
 */

/** Between two pages: a form feed. It is removed from the text itself. */
const PAGE_BREAK = '\f';

export function createTextCollector(maxBytes: number) {
	const parts: string[] = [];
	let held = '';
	let used = 0;
	let full = false;
	let cut = false;

	/** Keeps as much of `text` as fits, never half a character. */
	function keep(text: string): void {
		const size = Buffer.byteLength(text);
		if (size <= maxBytes - used) {
			parts.push(text);
			used += size;
			full = used === maxBytes;
			return;
		}
		// `encodeInto` stops before a character that does not fit.
		const { read } = new TextEncoder().encodeInto(
			text,
			new Uint8Array(maxBytes - used),
		);
		parts.push(text.slice(0, read));
		full = true;
		cut = true;
	}

	return {
		/** Adds a piece of the current page. After a cut, nothing more is taken. */
		add(piece: string): void {
			if (cut) return;
			const text = piece.replace(/[\0\f]/g, ' ');
			if (!/\S/.test(text)) {
				// Past the budget it can only be followed by a cut: stop holding it.
				if (held.length <= maxBytes) held += text;
				return;
			}
			keep(held + text);
			held = '';
		},
		breakPage(): void {
			if (held.length <= maxBytes) held += PAGE_BREAK;
		},
		/** No byte is left. */
		get full() {
			return full;
		},
		/** Some text did not fit. */
		get cut() {
			return cut;
		},
		text(): string {
			// A lone surrogate, from a broken character map, becomes U+FFFD.
			return parts.join('').toWellFormed();
		},
	};
}

export type TextCollector = ReturnType<typeof createTextCollector>;
