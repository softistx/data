/**
 * The optional peers, imported on first use so that the built subpath loads
 * without them. Text is read by pdf.js alone; drawing needs the canvas too.
 */

export type Pdfjs = {
	pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs');
	/** pdf.js's own folder, for its fonts, character maps and decoders. */
	assets: string;
};

function once<T>(load: () => Promise<T>, missing: string): () => Promise<T> {
	let loaded: Promise<T> | undefined;
	return () => {
		loaded ??= load().catch((cause: unknown) => {
			loaded = undefined;
			const code = (cause as { code?: string } | null)?.code;
			if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') {
				const text = String((cause as Error | null)?.message ?? '');
				if (!/Cannot find (module|package)/i.test(text)) throw cause;
			}
			throw new Error(missing, { cause });
		});
		return loaded;
	};
}

export const loadPdfjs = once<Pdfjs>(async () => {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const pkg = import.meta.resolve('pdfjs-dist/package.json');
	return { pdfjs, assets: pkg.slice(0, pkg.lastIndexOf('/') + 1) };
}, '@softistx/image/pdf needs the optional peer pdfjs-dist: run `bun add pdfjs-dist`');

export const loadCanvas = once(
	async () => (await import('@napi-rs/canvas')).createCanvas,
	'@softistx/image/pdf needs the optional peers pdfjs-dist and @napi-rs/canvas: run `bun add pdfjs-dist @napi-rs/canvas`',
);
