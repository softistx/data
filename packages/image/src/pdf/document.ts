/** What every `/pdf` call shares: reading the input, opening it, refusing it. */

import { ImageError } from '../errors/image-error';
import { type ImageInput, readInput } from '../input/read-input';
import { createLimit } from '../set/limit';
import { isWhole } from '../set/whole';
import type { Pdfjs } from './peers';

/** What the `/pdf` calls accept: the same inputs as `renderImage`. */
export type PdfInput = ImageInput;

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const PDF_HEADER = '%PDF-';

/** PDFs are worked on two at a time, drawn or read, like `renderImage`. */
export const pdfLimit = createLimit(2);

export function whole(
	name: string,
	value: unknown,
	min: number,
	max?: number,
): number {
	if (!isWhole(value, min, max)) {
		const range = max === undefined ? `${min} or more` : `${min} to ${max}`;
		throw new TypeError(
			`${name} must be a whole number of ${range}, got ${String(value)}`,
		);
	}
	return value;
}

/** A PDF starts with `%PDF-` within its first 1024 bytes (the spec's own tolerance). */
function looksLikePdf(bytes: Uint8Array): boolean {
	const head = bytes.subarray(0, 1024);
	const needle = PDF_HEADER.split('').map((c) => c.charCodeAt(0));
	for (let i = 0; i + needle.length <= head.length; i++) {
		if (needle.every((value, j) => head[i + j] === value)) return true;
	}
	return false;
}

/** The bytes of a PDF, within `maxBytes`, checked by their header. */
export async function readPdf(
	input: PdfInput,
	maxBytes: number,
	signal: AbortSignal | undefined,
): Promise<Uint8Array> {
	signal?.throwIfAborted();
	const bytes = await readInput(input, maxBytes);
	signal?.throwIfAborted();
	if (!looksLikePdf(bytes)) {
		throw new ImageError(
			'UNSUPPORTED_TYPE',
			'format',
			'the upload is not a PDF',
		);
	}
	return bytes;
}

export function undecodable(message: string, cause?: unknown): ImageError {
	const error = new ImageError('UNDECODABLE', 'decode', message);
	error.cause = cause;
	return error;
}

export type PdfDocument = Awaited<
	ReturnType<Pdfjs['pdfjs']['getDocument']>['promise']
>;

/**
 * Opens the document, hands it to `use`, and destroys it on every path.
 * `failure` opens the message of a document that cannot be opened.
 */
export async function withDocument<T>(
	{ pdfjs, assets }: Pdfjs,
	bytes: Uint8Array,
	failure: string,
	use: (doc: PdfDocument) => Promise<T>,
): Promise<T> {
	// pdf.js may transfer the buffer: give it a copy, the caller keeps theirs.
	const task = pdfjs.getDocument({
		data: bytes.slice(),
		useSystemFonts: false,
		verbosity: 0,
		standardFontDataUrl: `${assets}standard_fonts/`,
		wasmUrl: `${assets}wasm/`,
		cMapUrl: `${assets}cmaps/`,
		iccUrl: `${assets}iccs/`,
	});
	try {
		let doc: PdfDocument;
		try {
			doc = await task.promise;
		} catch (cause) {
			throw undecodable(`${failure}: it is damaged or encrypted`, cause);
		}
		if (doc.numPages < 1) throw undecodable(`${failure}: it has no page`);
		return await use(doc);
	} finally {
		await task.destroy().catch(() => undefined);
	}
}
