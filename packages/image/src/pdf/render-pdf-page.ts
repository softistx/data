import { ImageError } from '../errors/image-error';
import { type ImageInput, readInput } from '../input/read-input';
import {
	RENDER_CONTENT_TYPES,
	type RenderFormat,
} from '../render/render-image';
import { createLimit } from '../set/limit';
import { isWhole } from '../set/whole';

/** What `renderPdfFirstPage` accepts: the same inputs as `renderImage`. */
export type PdfInput = ImageInput;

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

export type PdfRenderedImage<F extends RenderFormat = RenderFormat> = {
	/** The PDF as read: its page count and the first page's size in points (1/72 inch), rotation applied. */
	source: { format: 'pdf'; pages: number; width: number; height: number };
	bytes: Uint8Array;
	width: number;
	height: number;
	contentType: (typeof RENDER_CONTENT_TYPES)[F];
};

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_PIXELS = 25_000_000;
const DEFAULT_QUALITY = 80;
const MAX_SIDE = 8192;
const PDF_HEADER = '%PDF-';

/** Renders decode two at a time, like `renderImage`. */
const limit = createLimit(2);

function whole(name: string, value: unknown, min: number, max?: number) {
	if (!isWhole(value, min, max)) {
		const range = max === undefined ? `${min} or more` : `${min} to ${max}`;
		throw new TypeError(
			`${name} must be a whole number of ${range}, got ${String(value)}`,
		);
	}
	return value;
}

function checkOptions(options: PdfRenderOptions) {
	const { format } = options;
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
	return {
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

/** A PDF starts with `%PDF-` within its first 1024 bytes (the spec's own tolerance). */
function looksLikePdf(bytes: Uint8Array): boolean {
	const head = bytes.subarray(0, 1024);
	const needle = PDF_HEADER.split('').map((c) => c.charCodeAt(0));
	for (let i = 0; i + needle.length <= head.length; i++) {
		if (needle.every((value, j) => head[i + j] === value)) return true;
	}
	return false;
}

type Peers = {
	pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs');
	createCanvas: typeof import('@napi-rs/canvas').createCanvas;
	assets: string;
};

let peers: Promise<Peers> | undefined;

async function loadPeers(): Promise<Peers> {
	try {
		const [pdfjs, canvas] = await Promise.all([
			import('pdfjs-dist/legacy/build/pdf.mjs'),
			import('@napi-rs/canvas'),
		]);
		const pkg = import.meta.resolve('pdfjs-dist/package.json');
		const assets = pkg.slice(0, pkg.lastIndexOf('/') + 1);
		return { pdfjs, createCanvas: canvas.createCanvas, assets };
	} catch (cause) {
		peers = undefined;
		const code = (cause as { code?: string } | null)?.code;
		if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') {
			const text = String((cause as Error | null)?.message ?? '');
			if (!/Cannot find (module|package)/i.test(text)) throw cause;
		}
		throw new Error(
			'@softistx/image/pdf needs the optional peers pdfjs-dist and @napi-rs/canvas: run `bun add pdfjs-dist @napi-rs/canvas`',
			{ cause },
		);
	}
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

function undecodable(cause: unknown, why: string): ImageError {
	const error = new ImageError(
		'UNDECODABLE',
		'decode',
		`the PDF cannot be rendered: ${why}`,
	);
	error.cause = cause;
	return error;
}

/**
 * The first page of a PDF as one picture: checked by its `%PDF-` header,
 * drawn on a white background at `width` (the height follows the page's
 * ratio, or `height` caps it), and encoded as JPEG, WebP or PNG through
 * `Bun.Image`. Same input types, limits and `ImageError` refusals as
 * `renderImage`; `UNSUPPORTED_TYPE` for bytes that are not a PDF,
 * `UNDECODABLE` for a PDF that is damaged, encrypted or has no page.
 *
 * Needs the optional peers `pdfjs-dist` and `@napi-rs/canvas`. No system
 * binary is used.
 *
 * ```ts
 * const { bytes, contentType } = await renderPdfFirstPage(blob, {
 *   width: 256,
 *   format: 'webp',
 * });
 * ```
 */
export async function renderPdfFirstPage<F extends RenderFormat>(
	input: PdfInput,
	options: PdfRenderOptions<F>,
): Promise<PdfRenderedImage<F>> {
	const { width, height, quality, maxBytes, maxPixels } = checkOptions(options);
	const { signal } = options;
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
	return limit(async () => {
		signal?.throwIfAborted();
		peers ??= loadPeers();
		const { pdfjs, createCanvas, assets } = await peers;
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
			let doc: Awaited<typeof task.promise>;
			try {
				doc = await task.promise;
			} catch (cause) {
				throw undecodable(cause, 'it is damaged or encrypted');
			}
			signal?.throwIfAborted();
			if (doc.numPages < 1) throw undecodable(undefined, 'it has no page');
			const page = await doc.getPage(1);
			const base = page.getViewport({ scale: 1 });
			if (!(base.width > 0 && base.height > 0)) {
				throw undecodable(undefined, 'the first page has no size');
			}
			let scale = width / base.width;
			if (height !== undefined) scale = Math.min(scale, height / base.height);
			const outWidth = Math.max(1, Math.round(base.width * scale));
			const outHeight = Math.max(1, Math.round(base.height * scale));
			if (
				outWidth > MAX_SIDE ||
				outHeight > MAX_SIDE ||
				outWidth * outHeight > maxPixels
			) {
				throw new ImageError(
					'TOO_LARGE',
					'pixels',
					`the page would render to ${outWidth}x${outHeight} pixels, over the limit`,
				);
			}
			const viewport = page.getViewport({ scale });
			const canvas = createCanvas(outWidth, outHeight);
			try {
				await page.render({
					// pdf.js types ask for DOM canvases; @napi-rs/canvas is the node-side twin.
					canvas: canvas as never,
					canvasContext: canvas.getContext('2d') as never,
					viewport,
					background: '#ffffff',
				}).promise;
			} catch (cause) {
				throw undecodable(cause, 'the first page is damaged');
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
				width: outWidth,
				height: outHeight,
				contentType: RENDER_CONTENT_TYPES[options.format],
			};
		} finally {
			await task.destroy().catch(() => undefined);
		}
	});
}
