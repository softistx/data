# Troubleshooting

Two kinds of failure come out of this package.

- **`ImageError`** is a refusal of the upload. It has a `code`
  (`TOO_LARGE`, `UNSUPPORTED_TYPE`, `UNDECODABLE`, `TOO_SMALL` or
  `INVALID_CROP` or `INVALID_OPTIONS`) and a `reason` (`bytes`, `pixels`, `format`,
  `heic-unavailable`, `decode`, `dimensions`, `crop` or `options`). It is raised before anything is stored, and its message never
  quotes the uploaded bytes. `INVALID_OPTIONS` comes from `renderImage` and
  `stripImage`, and from the `page` of `renderPdfPage`: the options of `defineImageSet` stay a `TypeError`. When Bun's own error caused it, that error is
  `error.cause`.
- **`TypeError` and `RangeError`** are for what the caller wrote: a bad option,
  an input of the wrong type, a size the set does not have. They
  are programming errors, not upload refusals.

Any other error is not this package's: it is rethrown untouched (see
[Errors that are not an `ImageError`](#errors-that-are-not-an-imageerror)).

- **Install and runtime**
  - [`@softistx/image needs Bun 1.4.1 or later, where Bun.Image exists`](#softistximage-needs-bun-141-or-later-where-bunimage-exists)
  - [`this machine cannot decode HEIC (Linux cannot)`](#this-machine-cannot-decode-heic-linux-cannot)
  - [`this machine cannot decode <format>`](#this-machine-cannot-decode-format)
  - [Memory grows under large images](#memory-grows-under-large-images)
  - [`@softistx/image/pdf needs the optional peer pdfjs-dist`](#softistximagepdf-needs-the-optional-peer-pdfjs-dist)
  - [`@softistx/image/pdf needs the optional peers pdfjs-dist and @napi-rs/canvas`](#softistximagepdf-needs-the-optional-peers-pdfjs-dist-and-napi-rscanvas)
  - [`the upload is not a PDF`](#the-upload-is-not-a-pdf)
  - [`the page would render to <w>x<h> pixels, over the limit`](#the-page-would-render-to-wxh-pixels-over-the-limit)
  - [`the PDF cannot be rendered: <why>`](#the-pdf-cannot-be-rendered-why)
  - [`the PDF's text cannot be read: <why>`](#the-pdfs-text-cannot-be-read-why)
  - [`page must be a whole number <range>, got <value>`](#page-must-be-a-whole-number-range-got-value)
- **Upload refusals (`ImageError`)**
  - [`the upload is over <maxBytes> bytes`](#the-upload-is-over-maxbytes-bytes)
  - [`the image has too many pixels`](#the-image-has-too-many-pixels)
  - [`the PNG has <w>x<h> pixels, over the <maxPixels> limit`](#the-png-has-wxh-pixels-over-the-maxpixels-limit)
  - [`the upload is not a JPEG, PNG, WebP or HEIC`](#the-upload-is-not-a-jpeg-png-webp-or-heic)
  - [`the <format> image cannot be decoded`](#the-format-image-cannot-be-decoded)
  - [`the PNG cannot be read: <why>`](#the-png-cannot-be-read-why)
  - [`the image is <w>x<h>, under <minSide>px on its short side`](#the-image-is-wxh-under-minsidepx-on-its-short-side)
  - [`the crop is <size>px, under the <minSide>px minimum`](#the-crop-is-sizepx-under-the-minsidepx-minimum)
- **Input and options**
  - [`image input must be a Uint8Array, an ArrayBuffer, a Blob or a ReadableStream of Uint8Array`](#image-input-must-be-a-uint8array-an-arraybuffer-a-blob-or-a-readablestream-of-uint8array)
  - [`a stream chunk must be a Uint8Array`](#a-stream-chunk-must-be-a-uint8array)
  - [`<option> must be a whole number of <range>, got <value>`](#option-must-be-a-whole-number-of-range-got-value)
  - [`sizes must be a non-empty array of whole numbers`](#sizes-must-be-a-non-empty-array-of-whole-numbers)
  - [`sizes must be unique, got [<sizes>]`](#sizes-must-be-unique-got-sizes)
  - [`format must be 'webp' or 'png', got <value>`](#format-must-be-webp-or-png-got-value)
  - [`lossless must be a boolean, got <value>`](#lossless-must-be-a-boolean-got-value)
  - [`lossless applies to WebP only: a PNG is always lossless`](#lossless-applies-to-webp-only-a-png-is-always-lossless)
  - [`quality applies to WebP only: a PNG is always lossless`](#quality-applies-to-webp-only-a-png-is-always-lossless)
- **Crops (`INVALID_CROP`)**
  - [`a crop is { x, y, size }, three whole numbers of 0 or more`](#a-crop-is--x-y-size--three-whole-numbers-of-0-or-more)
  - [`a <size>px crop at (<x>, <y>) does not fit the <w>x<h> image`](#a-sizepx-crop-at-x-y-does-not-fit-the-wxh-image)
  - [`a <w>x<h> region at (<x>, <y>) does not fit a <w>x<h> image`](#a-wxh-region-at-x-y-does-not-fit-a-wxh-image)
- **`renderImage`**
  - [`a crop is { x, y, width, height }, whole numbers: ...`](#renderimage)
  - [`a <w>x<h> crop at (<x>, <y>) does not fit the <w>x<h> image`](#renderimage)
  - [`the crop is <w>x<h>, under the <w>x<h> asked for`](#renderimage)
  - [`the picture would be <w>x<h>, over 8192 on a side; cap it with maxSide`](#renderimage)
  - [`<option> must be a whole number of <range>, got <value>` from `renderImage` (`INVALID_OPTIONS`)](#renderimage)
  - [`format must be 'jpeg', 'webp', 'png' or 'same', got <value>` and the quality `TypeError`](#renderimage)
- **Storage (`@softistx/image/s3`)**
  - [`<call>: size <n> is not one of the set's sizes (<sizes>)`](#call-size-n-is-not-one-of-the-sets-sizes-sizes)
  - [An S3 error from `replace`](#an-s3-error-from-replace)
  - [`remove` throws `NoSuchKey`, or the bytes stay after `remove`](#remove-throws-nosuchkey-or-the-bytes-stay-after-remove)
  - [The bucket is bound with a public `acl`](#the-bucket-is-bound-with-a-public-acl)
- **Errors that are not an `ImageError`**
  - [Errors that are not an `ImageError`](#errors-that-are-not-an-imageerror)

## Install and runtime

### `@softistx/image needs Bun 1.4.1 or later, where Bun.Image exists`

`TypeError`, thrown by `defineImageSet` before it reads any option.

**When:** the set is defined on a runtime where `Bun` is missing or
`Bun.Image` is not a function: a Bun older than 1.4.1, or Node.
**Why:** the package decodes and resizes with Bun's own `Bun.Image`, which Bun
added in 1.4.1. The check runs when the set is defined, so the failure shows at
startup rather than on the first upload. It is not an `ImageError`: it is not
the upload's fault.
**Fix:**

```sh
bun --version          # must be 1.4.1 or newer
```

```sh
bun upgrade
```

Upgrade the runtime that runs the process, the Docker image and CI included,
not only your machine. The package runs on Bun only: Node has no `Bun.Image`.

### `this machine cannot decode HEIC (Linux cannot)`

`ImageError`, `code: 'UNSUPPORTED_TYPE'`, `reason: 'heic-unavailable'`.

**When:** `process` is given a HEIC photo, on a Linux host.
**Why:** Bun decodes HEIC only through the operating system's codec, which
macOS and Windows have and Linux does not. The upload is a valid HEIC; this
machine cannot read it, so no limit or option of this package changes that.
**Fix:** ask the browser for a format the server can read. A file input with
an `accept` list of JPEG, PNG and WebP makes iOS convert a HEIC photo to JPEG
before it uploads it:

```html
<input type="file" accept="image/jpeg,image/png,image/webp" />
```

And tell the user, rather than a generic failure, when it still arrives:

```ts
import { ImageError } from '@softistx/image';

try {
	await avatars.process(await request.blob());
} catch (error) {
	if (error instanceof ImageError && error.reason === 'heic-unavailable') {
		return new Response('Please upload a JPEG, PNG or WebP photo', {
			status: 415,
		});
	}
	throw error;
}
```

Development on a Mac accepts HEIC, so the refusal can first show up in
production on Linux. Test the refusal, not only the happy path.

### `this machine cannot decode <format>`

`ImageError`, `code: 'UNSUPPORTED_TYPE'`, `reason: 'format'`. `<format>` is
`jpeg`, `png` or `webp`.

**When:** `process` on an upload whose first bytes say it is that format.
**Why:** Bun reported the format as unsupported on this build or machine. It is
rare for these three; check the Bun build before blaming the upload.
**Fix:**

```sh
bun --version
bun -e "console.log(typeof Bun.Image)"
```

Run the same bytes on a stock Bun 1.4.1 or newer. `error.cause` holds Bun's
error, with its `code` (`ERR_IMAGE_FORMAT_UNSUPPORTED`).

### Memory grows under large images

**When:** large photos are processed one after another or at once, for
example a burst of 36 MP uploads with a small crop, and the process grows by
hundreds of megabytes, or past a gigabyte, or is killed for memory.
**Why:** one call peaks at about Bun's decode of the source (4 bytes per pixel)
+ the intermediate PNG + the crop square, about `4 x (2 x the largest size)^2`
bytes. Bun 1.4.3 also holds on to each `png()` output until a later
collection, so sequential worst-case calls climb before the memory falls back.
Measured on photo-like JPEGs: a 256 px crop grows the process by about 150 MB
at 25 MP, 210 MB at 36 MP and 280 MB at 49 MP in one call, and 70 sequential
calls climbed to 716 MB at 25 MP and past 1.6 GB at 36 MP. Centred crops with
small sizes stay at about 17 MB; a small crop on a huge image, or large `sizes`
(`[4096]` on 49 MP peaked at 0.9 to 1.3 GB), are the expensive path.
`concurrency` limits the calls in flight, not this retention, so it is not a
hard ceiling.
**Fix:** lower `maxPixels` to what your users really upload (the default is
25 million), and keep `concurrency` low. The wait queue is unbounded and each
waiting call holds its bytes (up to `maxBytes`), so cap uploads before
`process` (a body limit in your server). The calls beyond `concurrency` wait
their turn, in order:

```ts
import { defineImageSet } from '@softistx/image';

const avatars = defineImageSet({
	maxPixels: 16_000_000, // a 16 MP photo is enough for a 256 px avatar
	concurrency: 1,
});
```

A photo over `maxPixels` is then refused as
[`the image has too many pixels`](#the-image-has-too-many-pixels), before it
is decoded. `maxBytes` bounds the bytes the upload may be, not the pixels it
claims: a small file can claim many pixels.

### `@softistx/image/pdf needs the optional peer pdfjs-dist`

**When:** the first `/pdf` call, when `pdfjs-dist` is not installed. A plain
`Error`; `error.cause` is the import failure.

**Fix:** `bun add pdfjs-dist`.

### `@softistx/image/pdf needs the optional peers pdfjs-dist and @napi-rs/canvas`

**When:** the first page drawn, when `@napi-rs/canvas` is not installed. A plain `Error`; `error.cause` is the import failure.

**Fix:** `bun add pdfjs-dist @napi-rs/canvas`. `@napi-rs/canvas` ships prebuilt
binaries for macOS, Linux (glibc and musl) and Windows; nothing else is needed.

### `the upload is not a PDF`

**When:** a `/pdf` call got bytes with no `%PDF-` in their first 1024
bytes (`ImageError` `UNSUPPORTED_TYPE`, reason `format`). A picture goes to
`renderImage` instead.

### `the page would render to <w>x<h> pixels, over the limit`

**When:** `renderPdfPage` or `renderPdfFirstPage` was asked for an output over `maxPixels` or over
8192 on a side (`ImageError` `TOO_LARGE`, reason `pixels`). Refused before the
page is drawn.

**Fix:** ask for a smaller `width` (or a `height` cap), or raise `maxPixels`.

### `the PDF cannot be rendered: <why>`

**When:** the PDF is damaged or password-protected (`it is damaged or
encrypted`), has no page, or the page asked for fails to draw (`page <n> is
damaged`, `page <n> has no size`) (`ImageError` `UNDECODABLE`,
reason `decode`). `error.cause` is pdf.js's own error.

**Fix:** none for the file; answer with a 4xx and keep the PDF without a preview.

### `the PDF's text cannot be read: <why>`

**When:** `extractPdfText` got a PDF that is damaged or password-protected
(`it is damaged or encrypted`), has no page, or has a page that cannot be read
(`page <n> is damaged`): `ImageError` `UNDECODABLE`, reason `decode`.
`error.cause` is pdf.js's own error. A PDF with no text is not this error: its
`text` is `''`.

**Fix:** none for the file; answer with a 4xx, or keep it out of the search index.

### `page must be a whole number <range>, got <value>`

**When:** `renderPdfPage` got a `page` below 1 or not whole, or one past the last
page (`ImageError` `INVALID_OPTIONS`, reason `options`).

**Fix:** ask for a page from 1 to `source.pages`.

## Upload refusals

### `the upload is over <maxBytes> bytes`

`ImageError`, `code: 'TOO_LARGE'`, `reason: 'bytes'`.

**When:** `process` on an upload bigger than `maxBytes` (default 5 MiB). A
`Uint8Array`, an `ArrayBuffer` or a `Blob` is checked by its size before it is
read; a stream is cancelled at the chunk that crosses the limit.
**Why:** the limit is a cap on what the server will read, never on what it
stores.
**Fix:** raise `maxBytes` if the limit is too tight, or answer the user. The
default admits most 12 MP photos, but a 48 MP phone JPEG is about 11 MB and is
refused here even where `maxPixels` would admit it:

```ts
const avatars = defineImageSet({ maxBytes: 10 * 1024 * 1024 });
```

### `the image has too many pixels`

`ImageError`, `code: 'TOO_LARGE'`, `reason: 'pixels'`.

**When:** `process` on an image whose width times height is over `maxPixels`
(default 25 million, which covers a 24 MP phone; a 48 MP phone is over it).
**Why:** a small file can decode to a huge image, and the decoded pixels are
what take the memory. Bun refuses it before decoding, with
`ERR_IMAGE_TOO_MANY_PIXELS` as `error.cause.code`.
**Fix:** answer the user with a smaller photo, or raise `maxPixels` knowing the
cost in [memory](#memory-grows-under-large-images):

```ts
const avatars = defineImageSet({ maxPixels: 100_000_000 });
```

### `the PNG has <w>x<h> pixels, over the <maxPixels> limit`

`ImageError`, `code: 'TOO_LARGE'`, `reason: 'pixels'`.

**When:** `process` on an image that passed the first pixel check but whose
intermediate PNG, read by this package's own reader, is over `maxPixels`.
**Why:** the pipeline shrinks the image to a PNG, then reads it itself while it
inflates, so `maxPixels` is checked twice. This second check is the
safety net behind the first; it should not fire for a normal upload.
**Fix:** the same as for the first check. If you see it with an image the
first check lets through, report it with the image's size and format.

### `the request is not an image: its content-type must be image/*`

`ImageError`, `code: 'UNSUPPORTED_TYPE'`, `reason: 'format'`.

**When:** `uploadImage` on a request whose `content-type` header is missing or
is not `image/*`, such as `text/plain` or `application/octet-stream`.
**Why:** the helper refuses before reading the body. (The bytes are still judged
by their first bytes afterwards.)
**Fix:** have the client send the file's own type, and answer the refusal with a
4xx (415):

```ts
await fetch('/images/item', {
	method: 'PUT',
	headers: { 'content-type': file.type }, // image/png, image/jpeg, ...
	body: file,
});
```

### `the upload is not a JPEG, PNG, WebP or HEIC`

`ImageError`, `code: 'UNSUPPORTED_TYPE'`, `reason: 'format'`.

**When:** `process` on bytes that start like none of the four formats: a GIF,
an AVIF, an SVG, a PDF, or a file renamed to `.jpg`.
**Why:** the type is judged from the first bytes, never from the file name or
the declared content type, so a lie in either changes nothing.
**Fix:** convert before uploading, or restrict the input and answer the user:

```html
<input type="file" accept="image/jpeg,image/png,image/webp" />
```

### `the <format> image cannot be decoded`

`ImageError`, `code: 'UNDECODABLE'`, `reason: 'decode'`. `<format>` is `jpeg`,
`png`, `webp` or `heic`.

**When:** `process` on a file that starts like that format but is truncated,
damaged or of a variant Bun does not read.
**Why:** the first bytes are right and the content is not. Bun's error, with
`ERR_IMAGE_DECODE_FAILED` or `ERR_IMAGE_UNKNOWN_FORMAT` as its `code`, is
`error.cause`.
**Fix:** ask the user for another file, and log the cause when the file looks
fine:

```ts
catch (error) {
	if (error instanceof ImageError && error.reason === 'decode') {
		console.warn('undecodable upload', error.cause);
	}
}
```

### `the PNG cannot be read: <why>`

`ImageError`, `code: 'UNDECODABLE'`, `reason: 'decode'`. `<why>` is one of
`no PNG signature`, `no IHDR chunk`, `the size is not valid`, `only 8-bit
samples are read`, `an interlaced PNG is not read`, `this colour type (a
palette, for one) is not read`, `no IDAT chunk`, and the other damage the
reader names.

**When:** `process`, in the step after the shrink, on the PNG that Bun
produced.
**Why:** this package reads that intermediate PNG with its own small decoder,
which accepts only what Bun's shrink writes. A refusal here means the
intermediate file was not what was expected, not that the upload was a bad
PNG: an uploaded interlaced or palette PNG is read by Bun first and re-encoded.
**Fix:** none on your side. Report it with the Bun version and the upload's
format and dimensions at <https://github.com/softistx/data/issues>.

### `the image is <w>x<h>, under <minSide>px on its short side`

`ImageError`, `code: 'TOO_SMALL'`, `reason: 'dimensions'`.

**When:** `process` with no `crop`, on an image whose short side is under
`minSide`. `minSide` defaults to the largest of `sizes` (256 with the
defaults), so that no variant is enlarged.
**Why:** a variant is never produced larger than its source.
**Fix:** ask for a bigger photo, or lower `minSide` and accept that the
largest variant is upscaled from less, or drop the large size:

```ts
const avatars = defineImageSet({ sizes: [128, 64] }); // minSide becomes 128
```

### `the crop is <size>px, under the <minSide>px minimum`

`ImageError`, `code: 'TOO_SMALL'`, `reason: 'dimensions'`.

**When:** `process` with a `crop` whose `size` is under `minSide`.
**Why:** `minSide` applies to the crop's own side when one is given. The
crop's shape and fit are checked first: a crop that does not fit the image is an
`INVALID_CROP`, whatever its size. Only a crop that fits and is under `minSide`
is `TOO_SMALL`.
**Fix:** make the cropper UI enforce the same minimum as the `minSide` option,
so it never offers a smaller crop. Do not raise `size` in code: a larger crop
at the same `x` and `y` can reach outside the image.

```ts
const avatars = defineImageSet({ sizes: [256, 64] }); // minSide is 256
// cropper: minimum crop size 256, the same number as the set's minSide
```

## Input and options

### `image input must be a Uint8Array, an ArrayBuffer, a Blob or a ReadableStream of Uint8Array`

`TypeError`.

**When:** `process` with anything else: a `string`, a `Buffer` from another
realm, a `File` wrapper, a `Response`, `undefined`.
**Why:** the input must be one of the four types.
**Fix:**

```ts
await avatars.process(await response.blob());
// or: await avatars.process(request.body!)  // a ReadableStream<Uint8Array>
```

### `a stream chunk must be a Uint8Array`

`TypeError`.

**When:** `process` on a `ReadableStream` that yields something other than
`Uint8Array`, a string for example.
**Why:** a stream is read chunk by chunk, and a text stream cannot be
concatenated into image bytes. The stream is cancelled.
**Fix:** pass a byte stream, not a text one:

```ts
const bytes: ReadableStream<Uint8Array> = (await fetch(url)).body!;
await avatars.process(bytes);
```

### `<option> must be a whole number of <range>, got <value>`

`TypeError`, thrown by `defineImageSet`, before any upload is read.

**When:** an option is a fraction, a string, `NaN` or out of its range.
`<option>` is `maxBytes`, `maxPixels`, `minSide`, `quality` (1 to 100),
`concurrency` (1 to 64) or `sizes[]` (1 to 4096).
**Why:** each is a count, and a wrong one would otherwise fail in the middle of
an upload.
**Fix:**

```ts
defineImageSet({ quality: 80, concurrency: 2, maxBytes: 5 * 1024 * 1024 });
```

Read `maxBytes` from an environment variable with `Number(...)` and check it
is whole.

### `sizes must be a non-empty array of whole numbers`

`TypeError`, thrown by `defineImageSet`.

**When:** `sizes` is not an array, or is empty.
**Why:** a set needs at least one variant.
**Fix:**

```ts
defineImageSet({ sizes: [256, 64] });
```

### `sizes must be unique, got [<sizes>]`

`TypeError`, thrown by `defineImageSet`.

**When:** `sizes` repeats a value, for example `[64, 64]`.
**Why:** two variants of one size would write the same key.
**Fix:**

```ts
defineImageSet({ sizes: [256, 64] });
```

### `format must be 'webp' or 'png', got <value>`

`TypeError`, thrown by `defineImageSet`.

**When:** `format` is anything else: `'avif'`, `'jpeg'`, or `'PNG'` in capitals.
**Why:** the variants are WebP or PNG only, and the value is compared exactly.
**Fix:**

```ts
defineImageSet({ format: 'png' });
```

### `lossless must be a boolean, got <value>`

`TypeError`, thrown by `defineImageSet`.

**When:** `lossless` is a string or a number, for example read from an
environment variable as `'true'`.
**Why:** a truthy check would make `'false'` lossless.
**Fix:**

```ts
defineImageSet({ lossless: process.env.LOSSLESS === 'true' });
```

### `lossless applies to WebP only: a PNG is always lossless`

`TypeError`, thrown by `defineImageSet`.

**When:** `lossless` is given (`true` or `false`) beside `format: 'png'`.
**Why:** a PNG has no lossy mode, so the option would be ignored silently.
**Fix:** drop `lossless`, or drop `format` for a lossless WebP:

```ts
defineImageSet({ format: 'png' }); // PNG
defineImageSet({ lossless: true }); // lossless WebP
```

### `quality applies to WebP only: a PNG is always lossless`

`TypeError`, thrown by `defineImageSet`.

**When:** `quality` is given beside `format: 'png'`.
**Why:** a PNG has no quality setting, so the option would be ignored silently.
**Fix:** drop `quality`:

```ts
defineImageSet({ format: 'png', sizes: [512] });
```

## Crops

### `a crop is { x, y, size }, three whole numbers of 0 or more`

`ImageError`, `code: 'INVALID_CROP'`, `reason: 'crop'`.

**When:** `process` with a `crop` whose `x`, `y` or `size` is a fraction, a
negative number or not a number, or a `crop` that is `null` or not an object.
**Why:** a crop is pixels in the oriented image, as the user sees it.
Cropper libraries often report fractions.
**Fix:**

Answer it with a 4xx (400): the crop comes from the request.

```ts
const crop = {
	x: Math.round(area.x),
	y: Math.round(area.y),
	size: Math.round(area.width),
};
await avatars.process(blob, { crop });
```

### A blank or non-numeric `?x=&y=&size=` is refused

`ImageError`, `code: 'INVALID_CROP'`, `reason: 'crop'`, with the message of
the crop entry above.

**When:** `uploadImage` or `cropFromQuery` on a query such as `?x=&y=2&size=3`
or `?x=abc&y=2&size=3`, or with only some of the three present.
**Why:** `cropFromQuery` turns a missing, blank or non-numeric value into `NaN`
instead of guessing, and the set refuses `NaN` as an invalid crop. Only a query
with none of the three gives the default centred crop.
**Fix:** send all three whole numbers, or none. Answer the error with a 4xx
(400): the crop comes from the request.

```ts
// PUT /images/item?x=0&y=0&size=300
```

### `a <size>px crop at (<x>, <y>) does not fit the <w>x<h> image`

`ImageError`, `code: 'INVALID_CROP'`, `reason: 'crop'`.

**When:** `process` with a `crop` that reaches outside the image, or has
`size` 0.
**Why:** `x + size` is over the width or `y + size` over the height. The crop is
in the oriented frame, after the EXIF rotation, so a crop computed on the
unrotated pixels of a phone photo misses.
**Fix:** clamp to the oriented size that the cropper showed, or send no crop and
get a centred square:

```ts
await avatars.process(blob); // centred square of the short side
```

### `a <w>x<h> region at (<x>, <y>) does not fit a <w>x<h> image`

`RangeError`.

**When:** never from a call that goes through `process`.
**Why:** an internal check on the pixels that the package crops, after the crop
has already been validated. Reaching it is a bug in this package.
**Fix:** report it at <https://github.com/softistx/data/issues> with the
image's size and format, and the crop given.

## `renderImage`

### `a crop is { x, y, width, height }, whole numbers: x and y of 0 or more, width and height of 1 or more`

`ImageError`, `code: 'INVALID_CROP'`, `reason: 'crop'`.

**When:** `renderImage` with a `crop` that is not an object, lacks a field, or has a
fraction, a negative `x` or `y`, or a `width` or `height` under 1.
**Why:** the crop is pixels of the upright picture, and cropper libraries often
report fractions. It comes from a request, so it is a refusal, not a bug.
**Fix:** round before sending, and answer 400.

```ts
const crop = {
	x: Math.round(area.x),
	y: Math.round(area.y),
	width: Math.round(area.width),
	height: Math.round(area.height),
};
await renderImage(blob, { crop, width: 800, height: 450, format: 'jpeg' });
```

### `a <w>x<h> crop at (<x>, <y>) does not fit the <w>x<h> image`

`ImageError`, `code: 'INVALID_CROP'`, `reason: 'crop'`.

**When:** `renderImage` with a rectangle that reaches outside the picture.
**Why:** `x + width` is over the picture's width or `y + height` over its
height, in the frame after EXIF rotation (JPEG only).
**Fix:** clamp the rectangle to `source.width` x `source.height`, or send no
crop. Read the size with a first call, or from the client's own preview.

### `the crop is <w>x<h>, under the <w>x<h> asked for`

`ImageError`, `code: 'TOO_SMALL'`, `reason: 'dimensions'` (the message says
`the image is` when there is no crop).

**When:** `renderImage` where the crop (or the whole picture) is smaller than
`width` or `height`.
**Why:** a picture is never enlarged.
**Fix:** clamp the target to the crop, keeping the ratio, or answer 422.

```ts
const scale = Math.min(1, crop.width / 800, crop.height / 450);
await renderImage(blob, {
	crop,
	width: Math.floor(800 * scale),
	height: Math.floor(450 * scale),
	format: 'jpeg',
});
```

### `the picture would be <w>x<h>, over 8192 on a side; cap it with maxSide`

`ImageError`, `code: 'TOO_LARGE'`, `reason: 'dimensions'`.

**When:** `renderImage` with `fit: 'inside'` (or `stripImage`) and no cap, on a
picture with a side over 8192 pixels, for example a 9000x2 strip.
**Why:** an output side is 1 to 8192, and the picture is never enlarged, so
without a cap there is nothing to bring it back in range. It is a refusal of
the upload, not a bug.
**Fix:** pass a `maxSide` (or a `width` and `height` box), or answer 413 or 422.

```ts
await renderImage(blob, { maxSide: 1024, format: 'same' }); // 9000x2 gives 1024x1
```

### `<option> must be a whole number of <range>, got <value>`, from `renderImage`

`ImageError`, `code: 'INVALID_OPTIONS'`, `reason: 'options'`. The same code
covers `maxSide cannot be set beside width or height`,
`maxSide applies to fit: 'inside', not 'fill'` and
`fit: 'fill' needs a width and a height; use maxSide or fit: 'inside' to keep the ratio`.

**When:** `renderImage` or `stripImage` with a `width`, `height`, `maxSide`,
`quality`, `maxBytes` or `maxPixels` that is not a whole number in range, or a
combination that has no meaning.
**Why:** sizes often come from a request, so a bad one is a refusal a handler
answers with a 4xx, not a `TypeError` that would become a 500.
**Fix:** keep sizes between 1 and 8192, set `maxSide` alone, or give both
`width` and `height` for the exact size.

### `format must be 'jpeg', 'webp', 'png' or 'same', got <value>`, `fit must be 'fill' or 'inside', got <value>`, and the `quality` `TypeError`

`TypeError`.

**When:** `renderImage` with another `format`, another `fit`, or a `quality`
beside `format: 'png'` (`quality applies to JPEG and WebP only: a PNG is always lossless`).
**Why:** these are the caller's code, checked on every call.
**Fix:** pass `'jpeg'`, `'webp'`, `'png'` or `'same'`, `'fill'` or `'inside'`, and
leave `quality` out for PNG.

## Storage

### `<call>: size <n> is not one of the set's sizes (<sizes>)`

`RangeError`, from `@softistx/image/s3`, for example
`presignGet: size 128 is not one of the set's sizes (256, 64)`. `<call>` is
`presignGet`, `bytes` or `keyFor` for a caller; `replace` and `remove` use the
same text internally.

**When:** `presignGet`, `bytes` or `keyFor` of a store, with a `size` the set
does not produce. It is the caller's bug, so it is a `RangeError`, not an
`ImageError`; a route that takes the size from a URL checks it against
`set.sizes` first and answers 404 (see [storing](guide/storing.md#serving)).
**Why:** the store's sizes are the set's sizes, and a key for another size would
point at nothing.
**Fix:** read the sizes off the set rather than writing numbers twice:

```ts
import { defineImageSet } from '@softistx/image';
import { bindImageStore } from '@softistx/image/s3';
import { bindBucket, defineBucket } from '@softistx/s3';

const avatarBucket = defineBucket({
	bucket: 'avatars',
	key: (p: { imageId: string; size: number }) =>
		`avatars/${p.imageId}/${p.size}.webp`,
});

const set = defineImageSet({ sizes: [256, 64] });
const store = bindImageStore(
	set,
	bindBucket(avatarBucket, {
		endpoint: 'https://s3.example.com', // your own, from the environment
		accessKeyId: 'access-key',
		secretAccessKey: 'secret-key',
	}),
);
const imageId = crypto.randomUUID();
store.presignGet({ imageId }, set.sizes[0]);
```

Refusals of the upload (`TOO_LARGE`, `UNSUPPORTED_TYPE`, ...) happen in
`replace` before anything is written, so a refused upload stored nothing.

### An S3 error from `replace`

**When:** a put to the bucket fails inside `replace`: a bad credential, a
network error, a missing bucket, a refused write (a bucket that does not accept
the set's `contentType` — `image/webp`, or `image/png` for a `format: 'png'`
set — or whose `maxSize` is under the largest variant) — or, since
`@softistx/s3` 0.6.0, a `TIMEOUT`: the bucket's `timeoutMs` bounds each variant's
put, so a default sized for reads can cut an upload (`replace` takes no
per-call timeout).
**Why:** the store does not wrap the service's errors. Every put is awaited,
then a best-effort delete removes the keys whose put succeeded (never the
refused one), and the first error is rethrown **unchanged**, so `@softistx/s3`'s
own handling and messages apply. A put that failed after sending (a network
error) may still land on the server after the cleanup.
**Fix:** for a `TIMEOUT`, raise the bucket's `timeoutMs` default. Otherwise
read the cause in [`@softistx/s3`'s troubleshooting](https://github.com/softistx/data/blob/develop/packages/s3/docs/troubleshooting.md)
and use a fresh id per upload, so that the cleanup never deletes an image that
is in use:

```ts
const imageId = crypto.randomUUID();
const { version } = await store.replace({ imageId }, await request.blob());
await store.remove({ imageId: former }); // only after the new one is stored
```

With fixed params, a failed `replace` leaves the object under the refused key
as it was, but the keys that were written by this call are removed, so the
image can end up with a mix of old and missing sizes: use a fresh id.

### `remove` throws `NoSuchKey`, or the bytes stay after `remove`

**When:** `remove` on a service that answers 404 to a delete of a missing object
(for example GCS), or on a versioned bucket.
**Why:** a 404 answer is thrown as `NoSuchKey`, not swallowed; and a versioned
bucket keeps the bytes behind delete markers.
**Fix:** save the new id first, then remove the former image, never inside a
transaction that may roll back; catch `NoSuchKey` where the service answers it,
and expire noncurrent versions with a lifecycle rule.

### The bucket is bound with a public `acl`

**When:** `bindBucket` was given `acl: 'public-read'` as a default.
**Why:** Bun sends it on every put, and the store promises objects that are
never public, but it does not pass an `acl` of its own, so the default wins;
on AWS a bucket with ACLs disabled refuses it.
**Fix:** bind the bucket without an `acl`. A bucket policy can still make
objects public if you want that.

## Errors that are not an `ImageError`

**When:** `process` throws something that is neither an `ImageError` nor one of
the `TypeError` or `RangeError` above: an out-of-memory or an unexpected Bun failure.
**Why:** only the Bun errors whose `code` means a refusal of the upload
(`ERR_IMAGE_TOO_MANY_PIXELS`, `ERR_IMAGE_FORMAT_UNSUPPORTED`,
`ERR_IMAGE_DECODE_FAILED`, `ERR_IMAGE_UNKNOWN_FORMAT`) are turned into an
`ImageError`, with Bun's error as `error.cause`. Any other error is rethrown
untouched, so a bug or an out-of-memory is never taken for a bad upload.
**Fix:** answer a 4xx only for an `ImageError`, and let the rest be a 5xx:

```ts
try {
	await avatars.process(blob);
} catch (error) {
	if (error instanceof ImageError) {
		return new Response(error.message, { status: 422 });
	}
	throw error; // a bug, or the runtime: log it, answer 500
}
```
