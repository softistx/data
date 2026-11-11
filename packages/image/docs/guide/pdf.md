# Thumbnail of a PDF

`renderPdfFirstPage` from `@softistx/image/pdf` draws page 1 of a PDF as one
picture (WebP, JPEG or PNG), with the same inputs, limits and `ImageError`
refusals as [`renderImage`](rendering.md). The page is drawn by
[pdf.js](https://github.com/mozilla/pdf.js) on a
[`@napi-rs/canvas`](https://github.com/Brooooooklyn/canvas) (prebuilt binaries,
no system binary), then encoded by `Bun.Image`, like every other picture of this
package.

## Install the two optional peers

Only the `/pdf` subpath needs them; the root entry and `/s3` never import them.

```sh
bun add pdfjs-dist @napi-rs/canvas
```

## Render

```ts
import { renderPdfFirstPage } from '@softistx/image/pdf';

const pdf = await Bun.file('document.pdf').arrayBuffer();
const { bytes, width, height, contentType, source } = await renderPdfFirstPage(pdf, {
	width: 256,
	format: 'webp',
});
// 256 x 362 for an A4 portrait page; source: { format: 'pdf', pages: 12, width: 595, height: 842 }
```

- `width` (1 to 8192) is the output width. A PDF is vector, so the page is drawn
  at that width, never stretched from a smaller picture, and the height follows
  the page's ratio (rotation applied).
- `height` is optional and caps the output: a tall page is scaled down to fit
  `width` x `height` and the output is then narrower than `width`.
- The page is drawn on a **white** background, so a JPEG has no black corners.
- `format`, `quality` (1 to 100, default 80; a `TypeError` with `png`),
  `maxBytes` (default 5 MiB), `maxPixels` (default 25 000 000, checked on the
  output size before the page is drawn) and `signal` work as in `renderImage`.
- `source` gives the page count and the size of page 1 in points (1/72 inch).

## Refusals

| `code` | `reason` | When |
| --- | --- | --- |
| `UNSUPPORTED_TYPE` | `format` | no `%PDF-` header in the first 1024 bytes |
| `TOO_LARGE` | `bytes`, `pixels` | the file is over `maxBytes`, or the page would render over `maxPixels` (or 8192 on a side) |
| `UNDECODABLE` | `decode` | the PDF is damaged, password-protected, has no page, or page 1 fails to draw; `error.cause` is pdf.js's error |

A missing peer is a plain `Error` naming the two packages (see
[troubleshooting](../troubleshooting.md#softistximagepdf-needs-the-optional-peers-pdfjs-dist-and-napi-rscanvas)).

## What to know

- Only page 1 is drawn. Fonts that a PDF does not embed use pdf.js's bundled
  standard fonts, not the system's.
- A PDF is untrusted input: `isEvalSupported` is off and system fonts are not
  read. A hostile file can still be slow to draw, so pass a `signal` with a
  timeout (`AbortSignal.timeout(10_000)`) when the upload is not yours.
- Calls draw two at a time, like `renderImage`.
