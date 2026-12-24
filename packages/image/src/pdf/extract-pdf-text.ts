import {
	DEFAULT_MAX_BYTES,
	type PdfDocument,
	type PdfInput,
	pdfLimit,
	readPdf,
	undecodable,
	whole,
	withDocument,
} from './document';
import { loadPdfjs } from './peers';
import { createTextCollector, type TextCollector } from './text-collector';

export type PdfTextOptions = {
	/** The most UTF-8 bytes `text` may have. Default 1 MiB (1 048 576). */
	maxTextBytes?: number;
	/** The most pages read, from the first. Default 1000. */
	maxPages?: number;
	/** The PDF's byte limit. Default 5 MiB. */
	maxBytes?: number;
	/** Aborts the call: it rejects with the signal's reason. */
	signal?: AbortSignal;
};

export type PdfText = {
	/**
	 * The text of the pages read, a form feed (`\f`) between two pages:
	 * `text.split('\f')[0]` is page 1. Empty for a PDF with no text layer (a
	 * scan); pages without text at the end add nothing.
	 */
	text: string;
	/** How many pages the document has. */
	pages: number;
	/** How many of them were read, from the first. */
	pagesRead: number;
	/** `true` when text was cut at `maxTextBytes` or pages were left unread. */
	truncated: boolean;
};

const DEFAULT_MAX_TEXT_BYTES = 1024 * 1024;
const DEFAULT_MAX_PAGES = 1000;
const CANNOT = "the PDF's text cannot be read";

type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;

/** Reads a page's text in chunks, so a huge page stops at the budget too. */
async function collectPage(
	page: PdfPage,
	into: TextCollector,
	signal: AbortSignal | undefined,
): Promise<void> {
	const reader = page.streamTextContent().getReader();
	let done = false;
	try {
		while (!into.cut) {
			signal?.throwIfAborted();
			const chunk = await reader.read();
			if (chunk.done) {
				done = true;
				return;
			}
			for (const item of chunk.value.items as {
				str?: string;
				hasEOL?: boolean;
			}[]) {
				into.add(item.str ?? '');
				if (item.hasEOL) into.add('\n');
			}
		}
	} finally {
		// pdf.js refuses a cancel whose reason is not an Error.
		if (!done) {
			await reader
				.cancel(new Error('enough text was read'))
				.catch(() => undefined);
		}
	}
}

/** Pages in order, until the budget or `maxPages` is reached. */
async function readPages(
	doc: PdfDocument,
	maxTextBytes: number,
	maxPages: number,
	signal: AbortSignal | undefined,
): Promise<PdfText> {
	const collector = createTextCollector(maxTextBytes);
	const last = Math.min(doc.numPages, maxPages);
	let pagesRead = 0;
	while (pagesRead < last && !collector.full) {
		// pdf.js works through microtasks: give timers, such as a timeout's, a turn.
		await new Promise((resolve) => setImmediate(resolve));
		signal?.throwIfAborted();
		const number = pagesRead + 1;
		if (number > 1) collector.breakPage();
		try {
			const page = await doc.getPage(number);
			try {
				await collectPage(page, collector, signal);
			} finally {
				page.cleanup();
			}
		} catch (cause) {
			signal?.throwIfAborted();
			throw undecodable(`${CANNOT}: page ${number} is damaged`, cause);
		}
		pagesRead = number;
	}
	signal?.throwIfAborted();
	return {
		text: collector.text(),
		pages: doc.numPages,
		pagesRead,
		truncated: collector.cut || pagesRead < doc.numPages,
	};
}

/**
 * The text layer of a PDF, in the order pdf.js gives it: the order the file
 * draws it in, which is the reading order for most documents but is not
 * rebuilt from the layout. Nothing is recognised from pictures: a scan has
 * empty text, not an error, so a caller can fall back to OCR.
 *
 * Refuses as `renderPdfPage` does: `TOO_LARGE`, `UNSUPPORTED_TYPE`, and
 * `UNDECODABLE` for a PDF that is damaged, encrypted or has no page.
 *
 * Needs the optional peer `pdfjs-dist` only.
 *
 * ```ts
 * const { text, truncated } = await extractPdfText(blob, {
 *   maxTextBytes: 256 * 1024,
 *   signal: AbortSignal.timeout(10_000),
 * });
 * const isScan = text === '' && !truncated;
 * ```
 */
export async function extractPdfText(
	input: PdfInput,
	options: PdfTextOptions = {},
): Promise<PdfText> {
	const maxTextBytes = whole(
		'maxTextBytes',
		options.maxTextBytes ?? DEFAULT_MAX_TEXT_BYTES,
		1,
	);
	const maxPages = whole('maxPages', options.maxPages ?? DEFAULT_MAX_PAGES, 1);
	const maxBytes = whole('maxBytes', options.maxBytes ?? DEFAULT_MAX_BYTES, 1);
	const { signal } = options;
	const bytes = await readPdf(input, maxBytes, signal);
	return pdfLimit(async () => {
		signal?.throwIfAborted();
		const pdfjs = await loadPdfjs();
		return withDocument(pdfjs, bytes, CANNOT, (doc) =>
			readPages(doc, maxTextBytes, maxPages, signal),
		);
	});
}
