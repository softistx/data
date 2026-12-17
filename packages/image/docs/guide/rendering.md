# Rendering one picture

`defineImageSet(...).process` makes squares in WebP or PNG. `renderImage` makes
**one** picture of any ratio, from a rectangle of the upload if you want, as
JPEG, WebP or PNG, or in the upload's own format with `format: 'same'`.

```ts
import { renderImage } from '@softistx/image';

const hero = await renderImage(await request.blob(), {
	crop: { x: 0, y: 120, width: 1600, height: 900 },
	width: 800,
	height: 450,
	format: 'jpeg',
	quality: 85,
});
await Bun.write('hero.jpg', hero.bytes); // hero.contentType is image/jpeg
```

## What it shares with a set

Same input types (`Uint8Array`, `ArrayBuffer`, `Blob`, `ReadableStream`), same
sniffing by first bytes, same `maxBytes` (default 5 MiB) and `maxPixels`
(default 25 000 000) checked before and during decoding, same JPEG EXIF
orientation, same stripping of ICC, EXIF, XMP and every other metadata. Calls
decode two at a time, in order; the wait is not bounded (see
[Processing](processing.md#memory-and-concurrency)).

## The crop

`crop` is `{ x, y, width, height }` in pixels of the **upright** picture (after
EXIF rotation, JPEG only), `(x, y)` being the top-left corner. All four are whole
numbers, `width` and `height` of 1 or more, and the rectangle must fit the
picture: otherwise `ImageError` `INVALID_CROP`. Without `crop`, or with a crop
that is the whole picture, nothing is cropped.

The picture is first shrunk (never enlarged) so that the crop keeps twice the
output size, then the rectangle is read out of it while it inflates, so the
full-size pixels are never held; this is the square crop's path, for any
rectangle. A focal point is just an offset: to keep a 16:9 window around a point
`(fx, fy)`, centre it and clamp inside the picture.

`bytes` is the upload and `source` comes from a first call (or the client's preview); `fx`, `fy` is the focal point in upright pixels.

```ts
const { source } = await renderImage(bytes, { width: 16, height: 9, format: 'png' });
const width = 1600;
const height = 900;
const x = Math.min(Math.max(0, Math.round(fx - width / 2)), source.width - width);
const y = Math.min(Math.max(0, Math.round(fy - height / 2)), source.height - height);
await renderImage(bytes, { crop: { x, y, width, height }, width: 800, height: 450, format: 'webp' });
```

## Size: fill, never enlarge

The crop is resized to exactly `width` x `height` with `fit: 'fill'`, which
stretches: give it the crop's ratio. A crop smaller than `width` or `height` on
either side is `TOO_SMALL` (`dimensions`), because a picture is never enlarged;
the caller clamps its target (see
[troubleshooting](../troubleshooting.md#renderimage)). Both are 1 to 8192.

## Keeping the ratio: `maxSide` and `fit: 'inside'`

When you only want a picture bounded (an avatar, a thumbnail), not a fixed
size, ask for an **inside** size. The ratio is kept, the EXIF orientation is
applied before the sides are read (a portrait phone photo is capped on its
upright height), and nothing is ever enlarged.

```ts
const bytes = new Uint8Array(await request.arrayBuffer());

// The long side at most 1024: a 9000x2 upload gives 1024x1, a 600x400 stays 600x400.
await renderImage(bytes, { maxSide: 1024, format: 'same' });

// A box: 800 wide at most, 600 tall at most. Either side may be left out.
await renderImage(bytes, { fit: 'inside', width: 800, height: 600, format: 'webp' });
```

- `maxSide` is the long side's cap; it cannot be set beside `width` or `height`.
- `fit: 'inside'` with a `width` and/or a `height` fits the picture in that box;
  a side left out is unbounded.
- Each output side is at least 1 pixel (a 9000x2 upload under `maxSide: 1024` is
  1024x1, not 1024x0).
- `crop` still works: the cap applies to the crop.
- With no cap at all, the output keeps the source size, and a side over 8192
  pixels is `TOO_LARGE` (`reason: 'dimensions'`), an `ImageError` and not a
  crash. Pass `maxSide` to shrink it instead.

### `stripImage`

`stripImage(input)` is `renderImage(input, { fit: 'inside', format: 'same' })`:
the picture upright, in its own format and size, with every metadata block
dropped.

```ts
import { stripImage } from '@softistx/image';

const { bytes, contentType } = await stripImage(await request.blob());
```

It takes `format`, `quality`, `maxBytes`, `maxPixels` and `signal`.

### What is dropped

Every render, whatever its size mode, re-encodes the picture from its pixels.
Nothing else of the upload is kept: JPEG APP1 (EXIF, GPS), APP2 (ICC), APP13
(IPTC) and COM segments and any bytes after the end of the image; PNG `tEXt`,
`zTXt`, `iTXt`, `eXIf` and `iCCP` chunks; WebP `EXIF`, `XMP ` and `ICCP`
chunks. The pixels are not converted to sRGB.

## Formats

| `format` | `contentType` | `quality` |
| --- | --- | --- |
| `'jpeg'` | `image/jpeg` | 1 to 100, default 80 |
| `'webp'` | `image/webp` | 1 to 100, default 80 |
| `'png'` | `image/png` | not allowed (`TypeError`) |
| `'same'` | the upload's own (a HEIC gives `image/jpeg`) | as the format it resolves to: a `quality` with an upload that resolves to PNG is the same `TypeError` as with `'png'` |

The result is `{ source, bytes, width, height, contentType }`; `source` is the
upload as read (its format and upright size), so a client can learn the size to
clamp the next crop.

## Aborting

Pass `signal`. It is checked before the bytes are read, when the call gets its
decode slot, and between the steps, and the call rejects with `signal.reason`.
A Bun step already running is not interrupted: it finishes, its result dropped.

## Refusals

The same `ImageError`s as a set (`TOO_LARGE`, `UNSUPPORTED_TYPE`, `UNDECODABLE`),
plus `INVALID_CROP` for the rectangle, `TOO_SMALL` for the target, and
`INVALID_OPTIONS` for a size or limit out of range or inconsistent (it can come
from a request, so it is an `ImageError` a handler answers with a 4xx). Only a
wrong kind of option (an unknown `format` or `fit`, a `quality` with `png`) is a
`TypeError`. See [troubleshooting](../troubleshooting.md#renderimage).

## Memory and concurrency of `renderImage`

`Bun.Image` decodes the upload in full, up to `maxPixels` (25 million pixels, roughly 100 MB as RGBA) per call, and shrinks and encodes it in one pass; the metadata blocks of the result are then dropped at the container level, with no pixel decoded (`Bun.Image` itself carries an ICC profile into its output).

Only a real crop (a rectangle smaller than the picture) goes through a shrunk PNG that is read while it inflates, which costs more.

Measured with `/usr/bin/time -l` on Bun 1.4.5 on a 4000x3000 JPEG capped to 1024 on the long side added about 18 MB of peak resident memory and took about 10 ms with no crop, and about 35 MB and 150 ms with a crop of the whole picture minus one pixel on each side; the figures (18 MB and 35 MB) are for that 4000x3000 JPEG and grow with the upload's pixels, so rely on `maxPixels` as the bound.

`renderImage` has its own limit of two simultaneous decodes, separate from the one of an image set and not configurable. `signal` is checked between steps, not in the middle of a decode. With `fit: 'fill'`, give a crop of the same ratio as `width` by `height`, or the picture is stretched.
