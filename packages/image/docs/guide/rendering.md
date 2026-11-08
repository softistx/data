# Rendering one picture

`defineImageSet(...).process` makes squares in WebP or PNG. `renderImage` makes
**one** picture of any ratio, from a rectangle of the upload if you want, as
JPEG, WebP or PNG.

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

## Formats

| `format` | `contentType` | `quality` |
| --- | --- | --- |
| `'jpeg'` | `image/jpeg` | 1 to 100, default 80 |
| `'webp'` | `image/webp` | 1 to 100, default 80 |
| `'png'` | `image/png` | not allowed (`TypeError`) |

The result is `{ source, bytes, width, height, contentType }`; `source` is the
upload as read (its format and upright size), so a client can learn the size to
clamp the next crop.

## Aborting

Pass `signal`. It is checked before the bytes are read, when the call gets its
decode slot, and between the steps, and the call rejects with `signal.reason`.
A Bun step already running is not interrupted: it finishes, its result dropped.

## Refusals

The same `ImageError`s as a set (`TOO_LARGE`, `UNSUPPORTED_TYPE`, `UNDECODABLE`),
plus `INVALID_CROP` for the rectangle and `TOO_SMALL` for the target. A bad
option is a `TypeError`. See [troubleshooting](../troubleshooting.md#renderimage).

## Memory and concurrency of `renderImage`

Without a crop (or with a crop that covers the whole image), `renderImage` hands the upload to `Bun.Image`, which decodes the full frame, up to `maxPixels` (25 million pixels, roughly 100 MB as RGBA) per call. With a crop, the image is first shrunk and streamed, so the held memory is much smaller. These figures are estimates, not measurements. `renderImage` has its own limit of two simultaneous decodes, separate from the one of an image set and not configurable. `signal` is checked between steps, not in the middle of a decode. With `fit: 'fill'`, give a crop of the same ratio as `width` by `height`, or the picture is stretched.
