# PDF pages and text

`@softistx/image/pdf` does two things with a PDF, with the same inputs as
[`renderImage`](rendering.md) and the same `ImageError` refusals:

- `renderPdfPage` draws any page as one picture (WebP, JPEG or PNG), and
  `renderPdfFirstPage` is its page 1, for a thumbnail;
- `extractPdfText` reads the text layer, for a search index or to tell that a
  scan needs OCR.

The PDF is read by [pdf.js](https://github.com/mozilla/pdf.js). A page is drawn
on a [`@napi-rs/canvas`](https://github.com/Brooooooklyn/canvas) (prebuilt
binaries, no system binary), then encoded by `Bun.Image`, like every other
picture of this package.

## Install the two optional peers

Only the `/pdf` subpath needs them; the root entry and `/s3` never import them.
Reading text loads `pdfjs-dist` alone; drawing a page needs both.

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
- `source` gives the page count and the size of the drawn page in points (1/72 inch).

## Render another page

`renderPdfPage` takes the same options and `page`, counted from 1 (default 1):

```ts
import { renderPdfPage } from '@softistx/image/pdf';

const { bytes } = await renderPdfPage(pdf, { page: 3, width: 1600, format: 'png' });
```

A `page` that is not a whole number of 1 or more, or that the document does not
have, is an `ImageError` `INVALID_OPTIONS` (reason `options`): it often comes
from a request, so answer it with a 4xx. Each call opens the PDF again.

## Refusals

| `code` | `reason` | When |
| --- | --- | --- |
| `UNSUPPORTED_TYPE` | `format` | no `%PDF-` header in the first 1024 bytes |
| `TOO_LARGE` | `bytes`, `pixels` | the file is over `maxBytes`, or the page would render over `maxPixels` (or 8192 on a side) |
| `UNDECODABLE` | `decode` | the PDF is damaged, password-protected, has no page, or the page fails to draw; `error.cause` is pdf.js's error |
| `INVALID_OPTIONS` | `options` | `renderPdfPage`: a `page` the document does not have |

A missing peer is a plain `Error` naming the two packages (see
[troubleshooting](../troubleshooting.md#softistximagepdf-needs-the-optional-peers-pdfjs-dist-and-napi-rscanvas)).

## Read the text

```ts
import { extractPdfText } from '@softistx/image/pdf';

const { text, pages, pagesRead, truncated } = await extractPdfText(pdf, {
	maxTextBytes: 256 * 1024,
	signal: AbortSignal.timeout(10_000),
});
const needsOcr = text === '' && !truncated;
const byPage = text.split('\f'); // byPage[0] is page 1
```

| Option | Default | What it bounds |
| --- | --- | --- |
| `maxTextBytes` | 1 MiB | the UTF-8 bytes of `text`, page breaks included |
| `maxPages` | 1000 | the pages read, from the first |
| `maxBytes` | 5 MiB | the PDF itself, as in `renderPdfPage` |
| `signal` | none | the time: checked between pages and between chunks of a page |

A bad `maxTextBytes`, `maxPages` or `maxBytes` is a `TypeError`. The refusals
are those of the table above, without `pixels` and `options`.

- **Pages** are separated by a form feed (`\f`), and a line of a page ends with
  `\n`. A page without text keeps its place, so the index of `split('\f')` is
  the page's; pages without text **at the end** add nothing, and a document with
  no text at all gives `''`. A form feed or a NUL inside the text becomes a space.
- **The cap** never cuts a character (a code point; an accent stored apart from
  its letter can be). Reading stops there, and `truncated` is `true`, as it is
  when `maxPages` left pages unread. `pagesRead` says how far it went.

### What the text is, and is not

- **Order.** pdf.js gives the text in the order the file draws it. That is the
  reading order of most documents, but no layout is rebuilt: columns, tables,
  headers and footers can come out interleaved.
- **Ligatures** such as `ﬁ` are written out (`fi`), and other compatibility
  characters are normalised by pdf.js. `œ` and accents stay as they are.
- **Right-to-left** text is put back in reading order by pdf.js, run by run;
  check your own documents when lines mix Arabic or Hebrew with Latin text.
- **Spaces** are those pdf.js finds between pieces of text; a tightly set or
  letter-spaced document can have words joined or split.
- **A scan** has no text layer: nothing is recognised from pictures. A scan that
  already went through OCR has a hidden layer, which is read.
- **A font without a Unicode map** can give wrong characters.
- A damaged page is not always refused: pdf.js reads what it can of a broken
  content stream.
- A PDF that only forbids copying (an owner password, no password to open it) is
  read like any other: honouring that permission is the application's choice.

## What to know

- Fonts that a PDF does not embed use pdf.js's bundled standard fonts, not the
  system's: system fonts are never read.
- A PDF is untrusted input. A hostile file can still be slow to draw or read, so
  pass a `signal` with a timeout when the upload is not yours. pdf.js runs on
  your thread: a signal is heard between its steps, not inside one.
- Calls work two at a time, drawn and read together.
