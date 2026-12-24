import { ImageError } from '../errors/image-error';
import {
	RENDER_CONTENT_TYPES,
	type RenderFormat,
} from '../render/render-image';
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
import { loadCanvas, loadPdfjs } from './peers';

export type PdfRenderOptions<F extends RenderFormat = RenderFormat> = {
	/** The output width, 1 to 8192. A PDF is vector: the page is drawn at this width, never stretched. */
	width: number;
	/**
	 * The most height the output may have, 1 to 8192. Default: the height the
	 * page's ratio gives. A page taller than `width` x `height` allows is
	 * scaled down to fit, so the output can be narrower than `width`.
	 */
	height?: number;
	format: F;
	/** JPEG or WebP quality, 1 to 100. Default 80. Refused with `png`. */
	quality?: number;
	/** The PDF's byte limit. Default 5 MiB. */
	maxBytes?: number;
	/** The most pixels the output may have. Default 25 000 000. */
	maxPixels?: number;
	/** Aborts the call: it rejects with the signal's reason. */
	signal?: AbortSignal;
};

export type PdfPageRenderOptions<F extends RenderFormat = RenderFormat> =
	PdfRenderOptions<F> & {
		/** The page to draw, counted from 1. Default 1. */
		page?: number;
	};

export type PdfRenderedImage<F extends RenderFormat = RenderFormat> = {
	/** The PDF as read: its page count and the drawn page's size in points (1/72 inch), rotation applied. */
	source: { format: 'pdf'; pages: number; width: number; height: number };
	bytes: Uint8Array;
	width: number;
	height: number;
	contentType: (typeof RENDER_CONTENT_TYPES)[F];
};

const DEFAULT_MAX_PIXELS = 25_000_000;
const DEFAULT_QUALITY = 80;
const MAX_SIDE = 8192;
const CANNOT = 'the PDF cannot be rendered';

/** A page number often comes from a request: a refusal, like `renderImage`'s. */
function badPage(range: string, page: unknown): ImageError {
	return new ImageError(
		'INVALID_OPTIONS',
		'options',
		`page must be a whole number ${range}, got ${String(page)}`,
	);
}

function checkOptions(options: PdfPageRenderOptions) {
	const { format, page = 1 } = options;
	if (format !== 'jpeg' && format !== 'webp' && format !== 'png') {
		throw new TypeError(
			`format must be 'jpeg', 'webp' or 'png', got ${String(format)}`,
		);
	}
	if (format === 'png' && options.quality !== undefined) {
		throw new TypeError(
			'quality applies to JPEG and WebP only: a PNG is always lossless',
		);
	}
	if (!Number.isSafeInteger(page) || page < 1) {
		throw badPage('of 1 or more', page);
	}
	return {
		page,
		width: whole('width', options.width, 1, MAX_SIDE),
		height:
			options.height === undefined
				? undefined
				: whole('height', options.height, 1, MAX_SIDE),
		quality: whole('quality', options.quality ?? DEFAULT_QUALITY, 1, 100),
		maxBytes: whole('maxBytes', options.maxBytes ?? DEFAULT_MAX_BYTES, 1),
		maxPixels: whole('maxPixels', options.maxPixels ?? DEFAULT_MAX_PIXELS, 1),
	};
}

/** The bytes as PNG by the canvas, or as JPEG/WebP through `Bun.Image`. */
async function encode(
	png: Uint8Array,
	format: RenderFormat,
	quality: number,
): Promise<Uint8Array> {
	if (format === 'png') return png;
	const image = new Bun.Image(png);
	return format === 'jpeg'
		? image.jpeg({ quality }).bytes()
		: image.webp({ quality }).bytes();
}

type Size = {
	width: number;
	height: number | undefined;
	maxPixels: number;
};

/** The page at its output size, refused over the limits before it is drawn. */
async function fitPage(doc: PdfDocument, number: number, size: Size) {
	const page = await doc.getPage(number).catch((cause: unknown) => {
		throw undecodable(`${CANNOT}: page ${number} is damaged`, cause);
	});
	const base = page.getViewport({ scale: 1 });
	if (!(base.width > 0 && base.height > 0)) {
		throw undecodable(`${CANNOT}: page ${number} has no size`);
	}
	let scale = size.width / base.width;
	if (size.height !== undefined) {
		scale = Math.min(scale, size.height / base.height);
	}
	const width = Math.max(1, Math.round(base.width * scale));
	const height = Math.max(1, Math.round(base.height * scale));
	if (
		width > MAX_SIDE ||
		height > MAX_SIDE ||
		width * height > size.maxPixels
	) {
		throw new ImageError(
			'TOO_LARGE',
			'pixels',
			`the page would render to ${width}x${height} pixels, over the limit`,
		);
	}
	return { page, base, width, height, viewport: page.getViewport({ scale }) };
}

/**
 * One page of a PDF as one picture: checked by its `%PDF-` header, drawn on a
 * white background at `width` (the height follows the page's ratio, or
 * `height` caps it), and encoded as JPEG, WebP or PNG through `Bun.Image`.
 * `page` counts from 1 and defaults to 1. Same input types, limits and
 * `ImageError` refusals as `renderImage`; `UNSUPPORTED_TYPE` for bytes that
 * are not a PDF, `UNDECODABLE` for a PDF that is damaged, encrypted or has no
 * page, `INVALID_OPTIONS` for a `page` the document does not have.
 *
 * Needs the optional peers `pdfjs-dist` and `@napi-rs/canvas`. No system
 * binary is used.
 *
 * ```ts
 * const { bytes, source } = await renderPdfPage(blob, {
 *   page: 3,
 *   width: 1600,
 *   format: 'png',
 * });
 * ```
 */
export async function renderPdfPage<F extends RenderFormat>(
	input: PdfInput,
	options: PdfPageRenderOptions<F>,
): Promise<PdfRenderedImage<F>> {
	const { page: number, quality, maxBytes, ...size } = checkOptions(options);
	const { signal } = options;
	const bytes = await readPdf(input, maxBytes, signal);
	return pdfLimit(async () => {
		signal?.throwIfAborted();
		const [pdfjs, createCanvas] = await Promise.all([
			loadPdfjs(),
			loadCanvas(),
		]);
		return withDocument(pdfjs, bytes, CANNOT, async (doc) => {
			signal?.throwIfAborted();
			if (number > doc.numPages) {
				throw badPage(`from 1 to ${doc.numPages}`, number);
			}
			const { page, base, width, height, viewport } = await fitPage(
				doc,
				number,
				size,
			);
			const canvas = createCanvas(width, height);
			try {
				await page.render({
					// pdf.js types ask for DOM canvases; @napi-rs/canvas is the node-side twin.
					canvas: canvas as never,
					canvasContext: canvas.getContext('2d') as never,
					viewport,
					background: '#ffffff',
				}).promise;
			} catch (cause) {
				throw undecodable(`${CANNOT}: page ${number} is damaged`, cause);
			}
			signal?.throwIfAborted();
			const out = await encode(
				canvas.toBuffer('image/png'),
				options.format,
				quality,
			);
			signal?.throwIfAborted();
			return {
				source: {
					format: 'pdf' as const,
					pages: doc.numPages,
					width: base.width,
					height: base.height,
				},
				bytes: out,
				width,
				height,
				contentType: RENDER_CONTENT_TYPES[options.format],
			};
		});
	});
}

/**
 * The first page of a PDF as one picture: `renderPdfPage` with `page: 1`, for
 * a thumbnail.
 *
 * ```ts
 * const { bytes, contentType } = await renderPdfFirstPage(blob, {
 *   width: 256,
 *   format: 'webp',
 * });
 * ```
 */
export function renderPdfFirstPage<F extends RenderFormat>(
	input: PdfInput,
	options: PdfRenderOptions<F>,
): Promise<PdfRenderedImage<F>> {
	return renderPdfPage(input, { ...options, page: 1 });
}
