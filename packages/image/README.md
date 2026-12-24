# @softistx/image

Avatar and photo uploads on **Bun's own `Bun.Image`**: an upload is checked by
its first bytes, cropped to a square, resized and re-encoded to WebP (or PNG), with
every piece of metadata stripped. `renderImage` makes one picture of any ratio,
from a rectangle, as JPEG too, or keeps the ratio under a cap; `stripImage` only
drops the metadata. Refusals are thrown before anything is
stored, and `@softistx/image/s3` stores the result in a `@softistx/s3` bucket.

```ts
import { defineImageSet } from '@softistx/image';

const avatars = defineImageSet();
const { variants } = await avatars.process(await request.blob());
// variants: a 256 px and a 64 px square, as image/webp
```

> **0.x.** The API is still settling.

## Install

`@softistx/image` is public on npm, with no registry setting and no token. It moved from
`@nxgt/image` (npm), which gets no new version: replace the name in your imports
and `package.json`.

```sh
bun add @softistx/image typescript @types/bun@^1.4.1
bun add @softistx/s3   # optional: only for @softistx/image/s3
bun add pdfjs-dist @napi-rs/canvas   # optional: only for @softistx/image/pdf
```

- **Bun 1.4.1 or later, and Bun only.** `Bun.Image` landed in 1.4.1; this
  package does not run on Node. It has no required dependency: the image
  work is Bun's own. HEIC decodes on macOS and Windows and is refused on Linux.
- `typescript` `^6.0.3 || ^7.0.0`: required peer.
- `@types/bun` `^1.4.1`: needed to typecheck the shipped declarations.
- `@softistx/s3`: **optional** peer, needed only for the `/s3` subpath. The root
  entry never imports it.
- `pdfjs-dist` `^6.5.0` and `@napi-rs/canvas` `^1.1.0`: **optional** peers, needed
  only for the `/pdf` subpath (pages and text of a PDF; text alone needs `pdfjs-dist`
  only). Prebuilt binaries, no system binary; the root entry never imports them.

## Subpaths

| Subpath | Exports |
| --- | --- |
| `@softistx/image` | `defineImageSet`, `renderImage`, `stripImage`, `cropFromQuery`, `ImageError`, and the types `RenderOptions`, `RenderedImage`, `RenderFormat`, `RenderFormatOption`, `FillSize`, `InsideSize`, `StripOptions`, `CropRect`, `ImageSet`, `ImageSetOptions`, `ImageFormat`, `ImageContentType`, `ProcessOptions`, `CropBox`, `ProcessedImage`, `ImageVariant`, `ImageInput`, `ImageErrorCode`, `ImageErrorReason` |
| `@softistx/image/pdf` | `renderPdfPage`, `renderPdfFirstPage`, `extractPdfText`, and the types `PdfRenderOptions`, `PdfPageRenderOptions`, `PdfRenderedImage`, `PdfTextOptions`, `PdfText`, `PdfInput` (needs `pdfjs-dist`, and `@napi-rs/canvas` to draw) |
| `@softistx/image/s3` | `bindImageStore`, `uploadImage`, and the types `ImageStore`, `StoredImage`, `StoredVariant` (needs `@softistx/s3`) |

## Process an upload

`defineImageSet` fixes what to make of an upload; `process` does it. The input
is a `Uint8Array`, an `ArrayBuffer`, a `Blob` or a `ReadableStream<Uint8Array>`.

```ts
import { defineImageSet, ImageError, type ImageErrorCode } from '@softistx/image';
import { Hono } from 'hono'; // hono is only the example router

const avatars = defineImageSet({ sizes: [256, 64] });
const app = new Hono();

app.post('/avatar', async (c) => {
	const form = await c.req.formData();
	const file = form.get('file');
	if (!(file instanceof Blob)) return c.json({ error: 'no file' }, 400);
	try {
		const { source, variants } = await avatars.process(file);
		return c.json({
			format: source.format,
			sizes: variants.map((v) => [v.size, v.bytes.byteLength]),
		});
	} catch (error) {
		if (error instanceof ImageError) {
			// a 4xx for every refusal: the upload or the crop is the caller's
			const statuses = {
				TOO_LARGE: 413,
				UNSUPPORTED_TYPE: 415,
				UNDECODABLE: 422,
				TOO_SMALL: 422,
				INVALID_CROP: 400,
				INVALID_OPTIONS: 400,
			} as const satisfies Record<ImageErrorCode, number>;
			return c.json(
				{ error: error.code, reason: error.reason },
				statuses[error.code],
			);
		}
		throw error; // anything else is a 500
	}
});
```

The result is `{ source, variants }`: `source` is the upload's format
(`'jpeg' | 'png' | 'webp' | 'heic'`) and its size after EXIF rotation, and
`variants` holds one square per size, in the order of `sizes`, each
with `size`, `width`, `height`, `contentType` (`image/webp`, or `image/png` with
`format: 'png'`) and `bytes`.

Any other input type is a `TypeError`.

## Store the variants

`bindImageStore` stores every size in a `@softistx/s3` bucket whose key takes a
`size` beside its other params. Put a **fresh id per upload** in the key.

```ts
import { randomUUID } from 'node:crypto';
import { defineImageSet } from '@softistx/image';
import { bindImageStore } from '@softistx/image/s3';
import { bindBucket, defineBucket } from '@softistx/s3';

const avatarBucket = defineBucket({
	bucket: 'avatars',
	key: (p: { imageId: string; size: number }) =>
		`avatars/${p.imageId}/${p.size}.webp`,
});

const avatars = bindImageStore(
	defineImageSet(),
	bindBucket(avatarBucket, {
		endpoint: 'https://s3.example.com', // your own, from the environment
		accessKeyId: 'access-key',
		secretAccessKey: 'secret-key',
	}),
);

const imageId = randomUUID();
const { version } = await avatars.replace({ imageId }, await request.blob());
// save imageId and version on the user, then remove the former image:
// await avatars.remove({ imageId: formerImageId });
const url = avatars.presignGet({ imageId }, 64, { expiresIn: 300 });
```

Objects are never public. The bucket must accept the set's `contentType`
(`image/webp` by default) and a `maxSize` of at
least the largest variant, and must be bound **without a public default `acl`**
(Bun would send it on every put). See [storing](docs/guide/storing.md) for why the key
carries a fresh id, how to serve images, and what a failed put leaves behind.

## Options

Every option is optional. A bad one throws a `TypeError` naming it when the
set is defined.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `sizes` | `number[]` | `[256, 64]` | the square sides to produce: unique whole numbers, 1 to 4096 |
| `maxBytes` | `number` | 5 MiB | the upload's byte limit. Most 12 MP photos fit; a 48 MP phone JPEG is about 11 MB and is refused unless you raise it |
| `maxPixels` | `number` | `25_000_000` | the most pixels (width x height) an upload may claim; covers 24 MP phone output. Raising it raises the worst-case memory (see [Traps](#traps)) |
| `minSide` | `number` | the largest of `sizes` | the smallest side the upload, or its crop, may have, so nothing is enlarged |
| `format` | `'webp' \| 'png'` | `'webp'` | the variants' format; the set's `format` and `contentType` say it, for the key's extension and the bucket's `contentType`. A PNG is several times the size of a WebP: check the bucket's `maxSize` |
| `lossless` | `boolean` | `false` | lossless WebP (WebP only: a PNG is always lossless) |
| `quality` | `number` | `80` | the WebP quality, 1 to 100 (WebP only) |
| `concurrency` | `number` | `2` | how many uploads decode at once, 1 to 64. Not a hard memory ceiling: Bun keeps each PNG it encodes until a later collection (see [Traps](#traps)) |

```ts
import { defineImageSet } from '@softistx/image';

const photos = defineImageSet({
	sizes: [1024, 256],
	maxBytes: 10 * 1024 * 1024,
	maxPixels: 40_000_000, // 36 MP and 40 MP phones: about 4 B/px at the peak
	quality: 85,
	concurrency: 1,
});
```

## Crop

The default is the centred square of the short side. Pass `crop: { x, y, size }`
to keep another one, in pixels of the picture **as a person sees it, after EXIF
rotation**: `(x, y)` is its top-left corner.

```ts
import { defineImageSet } from '@softistx/image';

const avatars = defineImageSet();
const { variants } = await avatars.process(await request.blob(), {
	crop: { x: 120, y: 40, size: 600 },
});
```

A crop that is not three whole numbers of 0 or more, or is not an object, or does not fit the image,
is an `ImageError` with the code `INVALID_CROP`, so a handler answers a 4xx. A crop that fits but is under `minSide` is refused as `TOO_SMALL`.
Orientation is applied for a JPEG only; a PNG or WebP orientation tag is ignored.

## Render one picture

`defineImageSet` makes squares. For one picture of any ratio, optionally a
rectangle of the upload, and as **JPEG**, WebP or PNG (or `format: 'same'`, the
upload's own), call `renderImage`; `stripImage` re-encodes at the source size
with the metadata dropped. `renderImage` takes the same input types and applies the same checks as a set: the first-bytes
sniffing, `maxBytes` and `maxPixels`, EXIF orientation, every metadata
stripped, and at most two decodes at a time.

```ts
import { renderImage } from '@softistx/image';

const { bytes, width, height, contentType } = await renderImage(
	await request.blob(),
	{
		crop: { x: 0, y: 120, width: 1600, height: 900 }, // the upright picture, in pixels
		width: 800,
		height: 450,
		format: 'jpeg', // image/jpeg
		quality: 85,
	},
);
```

The crop is resized to exactly `width` x `height` (`fit: 'fill'`: give it the
crop's ratio) and **never enlarged**: a crop smaller than `width` x `height` on
either side is `TOO_SMALL`, so a caller clamps its target to the crop. Without
`crop` the whole upright picture is used. A crop that is not four whole numbers
(`x`, `y` of 0 or more, `width`, `height` of 1 or more) or does not fit the
picture is `INVALID_CROP`. `signal` aborts the call with its reason.

### Keep the ratio, cap the long side

For an avatar or any picture you only want bounded, pass `maxSide` instead of
`width` and `height`. The ratio is kept, the EXIF orientation is applied first,
every metadata block is dropped, and nothing is ever enlarged. `format: 'same'`
keeps the upload's own format (a HEIC becomes a JPEG).

```ts
import { renderImage, stripImage } from '@softistx/image';

const bytes = new Uint8Array(await request.arrayBuffer());

const small = await renderImage(bytes, { maxSide: 1024, format: 'same' });
// a 9000x2 upload gives 1024x1; a 600x400 one stays 600x400

const boxed = await renderImage(bytes, { fit: 'inside', width: 800, height: 600, format: 'webp' });

const clean = await stripImage(bytes); // same format, same size, metadata dropped
```

Without a cap, a side over 8192 pixels is `TOO_LARGE` (reason `dimensions`),
never a crash. An option out of range, or `maxSide` beside a `width`, is an
`ImageError` with code `INVALID_OPTIONS`, so a handler that answers `ImageError`
with a 400 never returns a 500 for it.

**Migrating.** Until this release a bad `quality`, `width`, `height`,
`maxSide`, `maxBytes` or `maxPixels` made `renderImage` throw a `TypeError`; it is
now `ImageError('INVALID_OPTIONS')` (reason `options`), so a handler that
answers only `ImageError` with a 4xx now covers it too, and a `TypeError`
branch no longer sees it. A wrong kind of option (an unknown `format` or `fit`,
or `quality` with PNG, explicit or through `format: 'same'` on a PNG upload)
stays a `TypeError`.

## PDF pages and text

`renderPdfPage` draws a page of a PDF as JPEG, WebP or PNG
(`renderPdfFirstPage` is page 1, for a thumbnail), and `extractPdfText` reads
its text layer. Install the optional peers first:
`bun add pdfjs-dist @napi-rs/canvas`.

```ts
import { extractPdfText, renderPdfPage } from '@softistx/image/pdf';

const pdf = await request.blob();
const { bytes, contentType, source } = await renderPdfPage(pdf, {
	page: 2, // from 1, default 1
	width: 256, // height follows the page's ratio
	format: 'webp',
});
// source: { format: 'pdf', pages, width, height } (the page, in points)

const { text, pages, truncated } = await extractPdfText(pdf, {
	maxTextBytes: 256 * 1024,
});
// pages separated by '\f'; '' for a scan, so you can run OCR instead
```

Bytes without a `%PDF-` header are `UNSUPPORTED_TYPE`, a damaged or
password-protected PDF is `UNDECODABLE`, a page the document does not have is
`INVALID_OPTIONS`. See [PDF pages and text](docs/guide/pdf.md), with the limits
of the text's reading order.

## Output and metadata

Every variant is a WebP square by default. `format: 'png'` makes PNG squares
instead, each encoded once from the decoded upload (never through WebP), for a
consumer that does not read WebP, such as a PDF renderer; `lossless: true` makes
lossless WebP. `quality` and `lossless` are WebP's: either one beside
`format: 'png'` is a `TypeError`.

```ts
import { defineImageSet } from '@softistx/image';

const bytes = new Uint8Array(await request.arrayBuffer());
const forPdf = defineImageSet({ sizes: [512], format: 'png' });
const [logo] = (await forPdf.process(bytes)).variants;
await Bun.write(`logo-512.${forPdf.format}`, logo.bytes); // image/png

const exact = defineImageSet({ lossless: true }); // image/webp, lossless
```

The ICC profile, EXIF (GPS included), XMP and
every other metadata are removed, so a photo's location never reaches a stored
file.

```ts
import { defineImageSet } from '@softistx/image';

const bytes = new Uint8Array(await request.arrayBuffer());
const [large, small] = (await defineImageSet().process(bytes)).variants;
await Bun.write('avatar-256.webp', large.bytes);
await Bun.write('avatar-64.webp', small.bytes);
```

**Colour is not converted.** The ICC profile is dropped and this package does
not convert the pixels to sRGB, so a Display P3 or Adobe RGB photo may look a
little flatter.

## API

### `defineImageSet(options?)`

`(options?: ImageSetOptions) => ImageSet`. Fixes what to make of an upload and
checks the options once, when it is defined (see [Options](#options)). It
touches nothing and holds no connection.

### `ImageSet`

| Member | |
| --- | --- |
| `sizes` | `readonly number[]`, the sides it produces, in the order of the variants |
| `format` | `'webp' \| 'png'`, the variants' format, also the extension to put in a key |
| `contentType` | `'image/webp' \| 'image/png'`, the variants' content type |
| `process(input, { crop }?)` | `Promise<ProcessedImage>`: checks, crops, resizes and re-encodes `input` to the set's format, every metadata stripped |

```ts
type ImageInput = Uint8Array | ArrayBuffer | Blob | ReadableStream<Uint8Array>;
type CropBox = { x: number; y: number; size: number };
type ProcessOptions = { crop?: CropBox };

type ImageFormat = 'webp' | 'png';
// 'image/webp' for 'webp', 'image/png' for 'png'; both without an argument
type ImageContentType<F extends ImageFormat = ImageFormat> = /* ... */;

// F is the set's format: defineImageSet() is an ImageSet<'webp'>,
// defineImageSet({ format: 'png' }) an ImageSet<'png'>
type ProcessedImage<F extends ImageFormat = ImageFormat> = {
	source: { format: 'jpeg' | 'png' | 'webp' | 'heic'; width: number; height: number };
	variants: ImageVariant<F>[]; // one per size, in the order of `sizes`
};
type ImageVariant<F extends ImageFormat = ImageFormat> = {
	size: number;
	width: number;
	height: number;
	contentType: ImageContentType<F>; // the set's
	bytes: Uint8Array;
};
```

### `renderImage(input, options)`

`<F extends 'jpeg' | 'webp' | 'png' | 'same'>(input: ImageInput, options: RenderOptions<F>) => Promise<RenderedImage<F>>`.
See [Render one picture](#render-one-picture).

```ts
type CropRect = { x: number; y: number; width: number; height: number };
type RenderFormatOption = 'jpeg' | 'webp' | 'png' | 'same'; // 'same': the upload's own (a HEIC gives a JPEG)
type CommonOptions<F extends RenderFormatOption> = {
	crop?: CropRect; // upright picture; default: all of it
	format: F;
	quality?: number; // 1 to 100, default 80; a TypeError with 'png' (or 'same' on a PNG)
	maxBytes?: number; // default 5 MiB
	maxPixels?: number; // default 25 000 000
	signal?: AbortSignal;
};
// Exactly width x height, stretched, never enlarged:
type FillSize = { fit?: 'fill'; width: number; height: number; maxSide?: never };
// The ratio kept, the long side capped, never enlarged: maxSide alone, or a box.
type InsideSize =
	| { fit?: 'inside'; maxSide: number; width?: never; height?: never }
	| { fit: 'inside'; maxSide?: never; width?: number; height?: number };
// Each side 1 to 8192.
type RenderOptions<F extends RenderFormatOption = RenderFormatOption> =
	CommonOptions<F> & (FillSize | InsideSize);
type RenderedImage<F extends RenderFormatOption = RenderFormatOption> = {
	source: { format: 'jpeg' | 'png' | 'webp' | 'heic'; width: number; height: number };
	bytes: Uint8Array;
	width: number;
	height: number;
	contentType: 'image/jpeg' | 'image/webp' | 'image/png'; // follows F; with 'same', the upload's own (a HEIC gives image/jpeg)
};
```

### `stripImage(input, options?)`

`<F extends 'jpeg' | 'webp' | 'png' | 'same' = 'same'>(input: ImageInput, options?: StripOptions<F>) => Promise<RenderedImage<F>>`.
`renderImage(input, { fit: 'inside', format: 'same' })`: the picture upright,
re-encoded at its own size, every metadata block dropped.

```ts
type StripOptions<F> = {
	format?: F; // default 'same'
	quality?: number;
	maxBytes?: number;
	maxPixels?: number;
	signal?: AbortSignal;
};
```

### `renderPdfPage`, `renderPdfFirstPage`, `extractPdfText` (`@softistx/image/pdf`)

- `renderPdfPage<F>(input: ImageInput, options: PdfPageRenderOptions<F>) => Promise<PdfRenderedImage<F>>`
- `renderPdfFirstPage<F>(input: ImageInput, options: PdfRenderOptions<F>) => Promise<PdfRenderedImage<F>>`
- `extractPdfText(input: ImageInput, options?: PdfTextOptions) => Promise<PdfText>`

See [PDF pages and text](#pdf-pages-and-text).

```ts
type PdfRenderOptions<F extends RenderFormat = RenderFormat> = {
	width: number; // 1 to 8192
	height?: number; // 1 to 8192, a cap; default: the page's ratio
	format: F;
	quality?: number; // 1 to 100, default 80; a TypeError with 'png'
	maxBytes?: number; // default 5 MiB
	maxPixels?: number; // default 25 000 000
	signal?: AbortSignal;
};
type PdfPageRenderOptions<F extends RenderFormat = RenderFormat> =
	PdfRenderOptions<F> & { page?: number }; // from 1, default 1
type PdfRenderedImage<F extends RenderFormat = RenderFormat> = {
	source: { format: 'pdf'; pages: number; width: number; height: number }; // the drawn page, in points
	bytes: Uint8Array;
	width: number;
	height: number;
	contentType: 'image/jpeg' | 'image/webp' | 'image/png'; // follows F
};
type PdfTextOptions = {
	maxTextBytes?: number; // default 1 MiB, of UTF-8
	maxPages?: number; // default 1000
	maxBytes?: number; // the PDF, default 5 MiB
	signal?: AbortSignal;
};
type PdfText = {
	text: string; // '\f' between pages
	pages: number;
	pagesRead: number;
	truncated: boolean;
};
```

### `ImageError`

`class ImageError extends Error`, with `code: ImageErrorCode` and
`reason: ImageErrorReason` (see [Errors](#errors)). `extends Error`, not
`TypeError`, so a handler's `TypeError` branch never catches it.

```ts
type ImageErrorCode =
	| 'TOO_LARGE'
	| 'UNSUPPORTED_TYPE'
	| 'UNDECODABLE'
	| 'TOO_SMALL'
	| 'INVALID_CROP'
	| 'INVALID_OPTIONS';
type ImageErrorReason =
	| 'bytes'
	| 'pixels'
	| 'format'
	| 'heic-unavailable'
	| 'decode'
	| 'dimensions'
	| 'crop'
	| 'options';
```

### `cropFromQuery(params)`

`(params: URLSearchParams) => CropBox | undefined`. Reads the optional square
crop of an upload route from `?x=&y=&size=`: `undefined` when none of the three
is present, otherwise a crop where a missing, blank or non-numeric value is
`NaN`. Nothing is validated here: the set refuses it as `INVALID_CROP`.

```ts
import { cropFromQuery } from '@softistx/image';

const crop = cropFromQuery(new URL(request.url).searchParams);
const processed = await set.process(await request.blob(), { crop });
```

### `uploadImage(store, owner, request)` (`@softistx/image/s3`)

`<P extends { imageId: string }>(store, owner: Omit<P, 'imageId'>, request: Request) => Promise<{ id, version, variants }>`.
Refuses a request whose `content-type` is not `image/*` with
`UNSUPPORTED_TYPE`, then streams the body into `store.replace` under a fresh
`crypto.randomUUID()` id, with the crop of `cropFromQuery`. A body over the
byte limit is `TOO_LARGE`; a bad crop is `INVALID_CROP`. Save `id` and
`version`, then remove the former image.

```ts
import { uploadImage } from '@softistx/image/s3';

// PUT /images/item?x=0&y=0&size=300
const { id, version } = await uploadImage(avatars, { userId }, request);
```

### `bindImageStore(set, bucket)` (`@softistx/image/s3`)

`<P extends { size: number }>(set: ImageSet, bucket: BoundBucket<P>) => ImageStore<Omit<P, 'size'>>`.
The bucket's key takes a `size` number beside its other params; the store's
methods take the params without it.

| `ImageStore<P>` | |
| --- | --- |
| `replace(params, input, { crop }?)` | `Promise<StoredImage>`: processes the upload, puts every size with the set's `contentType`, returns `{ version, variants }`. A refused upload writes nothing; a failed put deletes only the keys whose put succeeded |
| `remove(params)` | `Promise<void>`: deletes every size; a missing object is fine |
| `presignGet(params, size, options?)` | a signed URL for one size (`options` is `@softistx/s3`'s `PresignGetOptions`). A `size` outside the set is a `RangeError` |
| `bytes(params, size)` | `Promise<Uint8Array \| undefined>` |
| `keyFor(params, size)` | the key of one size. A `size` outside the set is a `RangeError` |

```ts
type StoredImage<F extends ImageFormat = ImageFormat> = { version: string; variants: StoredVariant<F>[] };
type StoredVariant<F extends ImageFormat = ImageFormat> = {
	size: number;
	key: string;
	width: number;
	height: number;
	contentType: ImageContentType<F>; // the set's
	byteLength: number;
};
```

`version` is 16 hex characters of the SHA-256 over the variants' bytes: the
same picture processed again gives the same version, so it can be a
cache-busting query.

## Errors

A refusal is an `ImageError` whose `code` and `reason` tell a caller which
check failed. Every one is thrown before anything is stored.

| `code` | `reason` | When |
| --- | --- | --- |
| `TOO_LARGE` | `bytes`, `pixels` | the upload is over `maxBytes`, or claims more than `maxPixels` |
| `UNSUPPORTED_TYPE` | `format`, `heic-unavailable` | the first bytes are not a JPEG, PNG, WebP or HEIC (a PDF for the `/pdf` calls), a HEIC on a machine that cannot decode one (Linux), or a format this machine cannot decode |
| `UNDECODABLE` | `decode` | the format is right and the content is damaged or unsupported (for a PDF: damaged, password-protected or without a page) |
| `TOO_SMALL` | `dimensions` | the short side, or the crop, is under `minSide`; for `renderImage`, the crop (or picture) is smaller than `width` x `height` on either side |
| `INVALID_CROP` | `crop` | the `crop` is not three whole numbers of 0 or more (`{ x, y, width, height }` for `renderImage`), or does not fit the image |
| `INVALID_OPTIONS` | `options` | a `renderImage` or `stripImage` option is out of range (a side over 8192, a bad `quality`, `maxBytes` or `maxPixels`) or inconsistent (`maxSide` beside `width`, no size in the exact mode); or a `page` that `renderPdfPage` cannot draw |
| `TOO_LARGE` | `dimensions` | with `fit: 'inside'` and no cap, a side of the output would be over 8192 pixels: pass `maxSide` |

```ts
import { defineImageSet, ImageError } from '@softistx/image';

try {
	await defineImageSet().process(bytes);
} catch (error) {
	if (error instanceof ImageError) {
		console.log(error.code, error.reason, error.cause); // cause: Bun's error, when there is one
	}
}
```

Other errors (an S3 failure, an out-of-memory) are not turned into an
`ImageError`. A bad **option** of a set, a wrong kind of `renderImage` option (an unknown `format` or `fit`, a `quality` with `png`) or a wrong **input type** is a `TypeError`, and a
`size` the store does not have is a `RangeError`: all three are the caller's
code, not the upload.

The exact messages of the other errors, each explained in
[troubleshooting](docs/troubleshooting.md):

- `TypeError`: [`image input must be a Uint8Array, an ArrayBuffer, a Blob or a ReadableStream of Uint8Array`](docs/troubleshooting.md#image-input-must-be-a-uint8array-an-arraybuffer-a-blob-or-a-readablestream-of-uint8array)
- `TypeError`: [`a stream chunk must be a Uint8Array`](docs/troubleshooting.md#a-stream-chunk-must-be-a-uint8array)
- `TypeError` from an option: [`<option> must be a whole number of <min> or more, got <value>`, `<option> must be a whole number of <min> to <max>, got <value>`, `sizes must be a non-empty array of whole numbers`, `sizes must be unique, got [<sizes>]`](docs/troubleshooting.md#input-and-options)
- `ImageError` `INVALID_CROP`: [`a crop is { x, y, size }, three whole numbers of 0 or more`](docs/troubleshooting.md#a-crop-is--x-y-size--three-whole-numbers-of-0-or-more)
- `TypeError` from `renderImage`: [`format must be 'jpeg', 'webp', 'png' or 'same', got <value>`, `fit must be 'fill' or 'inside', got <value>`, `quality applies to JPEG and WebP only: a PNG is always lossless`](docs/troubleshooting.md#renderimage)
- `ImageError` `INVALID_OPTIONS` from `renderImage`: [`<option> must be a whole number of <range>, got <value>`, `maxSide cannot be set beside width or height`](docs/troubleshooting.md#renderimage)
- `ImageError` `TOO_LARGE` from `renderImage`: [`the picture would be <w>x<h>, over 8192 on a side; cap it with maxSide`](docs/troubleshooting.md#renderimage)
- `ImageError` `INVALID_CROP` from `renderImage`: [`a crop is { x, y, width, height }, whole numbers: ...`, `a <w>x<h> crop at (<x>, <y>) does not fit the <w>x<h> image`](docs/troubleshooting.md#renderimage)
- `ImageError` `TOO_SMALL` from `renderImage`: [`the crop is <w>x<h>, under the <w>x<h> asked for`](docs/troubleshooting.md#renderimage)
- `ImageError` `INVALID_CROP`: [`a <size>px crop at (<x>, <y>) does not fit the <w>x<h> image`](docs/troubleshooting.md#a-sizepx-crop-at-x-y-does-not-fit-the-wxh-image)
- `RangeError`: [`<call>: size <n> is not one of the set's sizes (<sizes>)`](docs/troubleshooting.md#call-size-n-is-not-one-of-the-sets-sizes-sizes)
- `TypeError` on an old Bun: [`@softistx/image needs Bun 1.4.1 or later, where Bun.Image exists`](docs/troubleshooting.md#softistximage-needs-bun-141-or-later-where-bunimage-exists)

## What does not compile

Each is a `@ts-expect-error` case in `test/types/process.ts` or
`test/types/s3.ts`.

- An input that is a string (a path) or a number, and a `crop` without `x`,
  `y` and `size` or given as a width and a height.
- `sizes` that is a number or a list of strings, an option the set does not
  have, and a `process` option other than `crop`.
- An `ImageError` built with a `code` or a `reason` that is not in the lists.
- A bucket whose key has no `size`, a `size` that is a string or optional, or
  that is passed inside the params.
- Params missing `imageId` (or whatever the key names) on `replace`, `remove`
  or `keyFor`, a `replace` of a number, and a `remove` with a non-string id.
- A `format` other than `'webp'` or `'png'`, `lossless` or `quality` beside
  `format: 'png'`, and a `lossless` that is not a boolean; a png set's
  `contentType` (and its variants') is `'image/png'`, so assigning it to
  `'image/webp'` does not compile.

## Traps

- **Bun 1.4.3 holds on to every `png()` output.** The pipeline encodes one PNG
  per call (the shrunk image), and Bun keeps it until a later collection, about
  its size per call, giving memory back only in bursts. Measured on photo-like
  JPEGs: 70 sequential calls with a 256 px crop climbed to about 720 MB at
  25 MP and past 1.6 GB at 36 MP, then fell back. A centred crop with the
  default sizes stays flat (about 17 MB). The expensive path is a small `crop`
  on a huge image, or large `sizes`: one call peaks at about Bun's decode of the
  source (4 bytes per pixel) + the intermediate PNG + the crop square
  (about `4 x (2 x the largest size)^2` bytes). `concurrency` limits the calls
  in flight, **not** this retention, so it is not a hard memory ceiling; lower
  `maxPixels` to shrink both. These figures were measured with the default
  WebP output. A `format: 'png'` set also keeps one `png()` output per size,
  on top of the shrink's; not yet measured. See [processing](docs/guide/processing.md#memory-and-concurrency).
- **A PNG variant is several times the size of a WebP one.** A `format: 'png'`
  set stores much larger objects for a photo, so the bucket's `maxSize` must
  allow for the largest PNG variant, or every put is refused.
- **The default `maxBytes` refuses large phone photos.** `maxPixels` (25 MP)
  admits a 24 MP photo, but 5 MiB refuses many JPEGs above about 12 MP, and a 48 MP one
  (about 11 MB) always. Raise `maxBytes` with `maxPixels`.
- **There is no `acl` option, and a public default `acl` applies.** The store
  passes only `type` on a put, so an `acl` given to `bindBucket` is sent on
  every object. Bind the bucket without one.
- **HEIC is refused on Linux** (`UNSUPPORTED_TYPE`, `heic-unavailable`); it
  decodes on macOS and Windows only.
- **Fixed params plus `remove(former)` delete the new image.** With a key that
  does not change, `replace` writes under the same keys the former image used,
  so removing "the former" removes what you just stored. Use a fresh id per
  upload and remove the former id's set afterwards.
- **Orientation is applied for a JPEG only.** The orientation tag of a PNG or a
  WebP is ignored, so a `crop` is in the stored frame for those.
- **The wait queue behind `concurrency` is unbounded**, and each waiting call
  holds its upload's bytes (up to `maxBytes`). Cap uploads before `process`.
- **`renderImage` option errors changed class.** A bad `quality`, size or limit
  is `ImageError('INVALID_OPTIONS')`, no longer a `TypeError` (a bad `crop` was
  already `INVALID_CROP`): a handler that mapped `TypeError` to a 500 and
  `ImageError` to a 4xx now answers 4xx. Only the wrong kind of option stays a
  `TypeError`.
- **`fit: 'inside'` with no cap is not unbounded.** Without `maxSide`, `width`
  or `height`, a picture whose long side is over 8192 pixels is `TOO_LARGE`
  (`dimensions`) rather than capped: pass `maxSide` to shrink it.
- **A bad `crop` is an `ImageError`** (`INVALID_CROP`), not a `RangeError`:
  answer it with a 4xx like the other refusals.

## Documentation

- [docs/README.md](docs/README.md): the index of the guides.
- [Processing](docs/guide/processing.md): inputs, limits, the crop, memory, HEIC.
- [Rendering](docs/guide/rendering.md): `renderImage`, rectangle crops, JPEG, never enlarging.
- [PDF pages and text](docs/guide/pdf.md): `renderPdfPage`, `extractPdfText`, the optional peers, refusals, reading order.
- [Storing](docs/guide/storing.md): bucket keys, the fresh-id recipe, serving.
- [docs/troubleshooting.md](docs/troubleshooting.md): the messages a consumer sees, and their fixes.
- [docs/roadmap.md](docs/roadmap.md): what is next.
