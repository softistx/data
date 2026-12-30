# @softistx/image

## 0.8.2

### Patch Changes

- [#561](https://github.com/softistx/data/pull/561) [`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change.
- Updated dependencies [[`e751df2`](https://github.com/softistx/data/commit/e751df2e98885d4a49456ad0e35b5e1720ed821d)]:
  - @softistx/s3@0.14.1

## 0.8.1

### Patch Changes

- Updated dependencies [[`5bf5344`](https://github.com/softistx/data/commit/5bf53445a472547f813e97fbb18d7887b3abd740)]:
  - @softistx/s3@0.14.0

## 0.8.0

### Minor Changes

- [#536](https://github.com/softistx/data/pull/536) [`cfa68e5`](https://github.com/softistx/data/commit/cfa68e520758aeadfc1f56abba3a80df7ceb20db) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `@softistx/image/pdf` draws any page of a PDF and reads its text layer.

  - `renderPdfPage(input, { page, ... })` draws the page asked for, from 1. A page
    the document does not have is an `ImageError` `INVALID_OPTIONS`.
    `renderPdfFirstPage` is unchanged.
  - `extractPdfText(input, { maxTextBytes, maxPages, maxBytes, signal })` returns
    `{ text, pages, pagesRead, truncated }`: pages separated by a form feed, text
    capped without cutting a character, and `''` for a PDF with no text layer. It
    needs the optional peer `pdfjs-dist` only.

## 0.7.0

### Minor Changes

- [#487](https://github.com/softistx/data/pull/487) [`8b09f6c`](https://github.com/softistx/data/commit/8b09f6c242ab41e888fa837976043b75a10c16b7) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `renderImage` keeps the ratio when asked: `maxSide` (or `fit: 'inside'` with a `width` and/or `height`) caps the long side without ever enlarging, applies the EXIF orientation first, and `format: 'same'` keeps the upload's format. New `stripImage(input)` re-encodes at the source size with every metadata block dropped. A side over 8192 pixels is a `TOO_LARGE` `ImageError` (`reason: 'dimensions'`), and an out-of-range or inconsistent option is a new `INVALID_OPTIONS` `ImageError` instead of a `TypeError`, so a handler that answers an `ImageError` with a 4xx no longer returns a 500. Every output of `renderImage` is now cleaned at the container level, so an ICC profile (JPEG APP2, PNG `iCCP`, WebP `ICCP` with its `VP8X` flag), which `Bun.Image` carries into its output, is dropped too, as documented; only a real crop goes through a shrunk PNG, which costs about twice the memory and roughly 15 times the time of the direct path (measured on a 4000x3000 JPEG: +18 MB and 10 ms against +35 MB and 150 ms).
  
  Migrating: a bad `quality`, `width`, `height`, `maxSide`, `maxBytes` or `maxPixels` that `renderImage` used to refuse with a `TypeError` is now `ImageError('INVALID_OPTIONS')` (`reason: 'options'`); a handler that answered only `ImageError` with a 4xx now answers these too. A wrong kind of option (an unknown `format` or `fit`, or `quality` with PNG, explicit or through `format: 'same'` on a PNG upload) stays a `TypeError`.

## 0.6.2

### Patch Changes

- [#470](https://github.com/softistx/data/pull/470) [`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Publish on npmjs with public access: no token or scope mapping is needed to install.
- Updated dependencies [[`fdf5df6`](https://github.com/softistx/data/commit/fdf5df6ef4c780aad92036f54b05f2fc03e51528)]:
  - @softistx/s3@0.13.2

## 0.6.1

### Patch Changes

- [#445](https://github.com/softistx/nxgt-data/pull/445) [`5a4bebb`](https://github.com/softistx/nxgt-data/commit/5a4bebb28fd1d746c6a07b43566a83ff4684b85f) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Published publicly on npmjs: every package is now public on the npm registry, so `bun add @softistx/<name>` needs no registry setting and no token. Each README install section says so. Each version is packed once and that tarball is what is published.
- Updated dependencies [[`5a4bebb`](https://github.com/softistx/nxgt-data/commit/5a4bebb28fd1d746c6a07b43566a83ff4684b85f)]:
  - @softistx/s3@0.13.1

## 0.6.0

### Minor Changes

- [#391](https://github.com/softistx/nxgt-data/pull/391) [`e2bdf28`](https://github.com/softistx/nxgt-data/commit/e2bdf284f66034875a48db57390f5d517ece1a71) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `renderPdfFirstPage` on a new `@softistx/image/pdf` subpath: page 1 of a PDF rendered to a JPEG, WebP or PNG thumbnail, with the same inputs, limits and `ImageError` refusals as `renderImage`. It draws with the optional peers `pdfjs-dist` and `@napi-rs/canvas` (prebuilt binaries, no system binary) and encodes with `Bun.Image`; the root entry never imports them. Fixes [#390](https://github.com/softistx/nxgt-data/issues/390).

## 0.5.0

### Minor Changes

- [#376](https://github.com/softistx/nxgt-data/pull/376) [`d5af478`](https://github.com/softistx/nxgt-data/commit/d5af4785f53ad490b3023b280a24af50853a411a) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `renderImage`: one picture of any ratio from a rectangular `crop` (`{ x, y, width, height }`, in pixels of the upright picture), resized to `width` x `height` without ever enlarging (`TOO_SMALL` otherwise) and encoded as JPEG, WebP or PNG. It shares the set's input types, sniffing, `maxBytes`, `maxPixels`, EXIF orientation, metadata stripping and two-at-a-time decoding, and takes an `AbortSignal`. `defineImageSet` is unchanged.

## 0.4.0

### Minor Changes

- [#360](https://github.com/softistx/nxgt-data/pull/360) [`fab3566`](https://github.com/softistx/nxgt-data/commit/fab3566e9effcefa4bb3772f564f313072f8ccfb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add a per-set output format: `defineImageSet({ format: 'png' })` makes `image/png` variants, each size encoded once from the decoded upload (never through WebP), and `lossless: true` makes lossless WebP. The default stays lossy WebP at `quality` 80, unchanged. The set gives its `format` (the extension to put in a key) and `contentType`, `ImageVariant` and `StoredVariant` carry it, and `bindImageStore` puts each variant with it. `quality` or `lossless` beside `format: 'png'`, an unknown `format` and a non-boolean `lossless` are `TypeError`s naming the option. New types `ImageFormat` and `ImageContentType`.
  
  **Breaking (types only; no runtime change for an existing set).** The set's types now carry its format: `ImageSet<F>`, `ProcessedImage<F>`, `ImageVariant<F>`, `StoredImage<F>`, `StoredVariant<F>` and `ImageStore<P, F>`, with `F` inferred by `defineImageSet` from `format` (`'webp'` when absent), so `defineImageSet().contentType` is `'image/webp'` and a png set's is `'image/png'`. Each type defaults to either format, so `ImageSet` alone still takes any set. What can break, and how to adapt:
  
  - `interface X extends ImageSetOptions` no longer compiles (TS2312: `ImageSetOptions` is now a union, so that `quality` and `lossless` are refused beside `format: 'png'`). Write `type X = ImageSetOptions & { ... }`.
  - A hand-written object typed `ImageSet` (a test double) now needs `format` and `contentType` (TS2741). Add `format: 'webp', contentType: 'image/webp'`, or type it `ImageSet<'webp'>`.
  - Code holding an unparameterised `ImageSet`, `ImageVariant`, `ProcessedImage`, `StoredImage`, `StoredVariant` or `ImageStore<P>`, or calling `bindImageStore` or `uploadImage` with only `P` written (`bindImageStore<P>(...)`), sees `contentType` as `'image/webp' | 'image/png'`, so assigning it to `'image/webp'` fails. Let the type be inferred from `defineImageSet` (and both calls' type arguments too), or write `ImageSet<'webp'>` (and so on).
  - A mapped type over `ImageSetOptions` (`Omit`, `Pick`, `Partial`) loses the union, so its result is refused by `defineImageSet` (TS2345). Take `ImageSetOptions` as it is, or map each member of the union.

## 0.3.1

### Patch Changes

- Updated dependencies [[`8426eee`](https://github.com/softistx/nxgt-data/commit/8426eeebafb574b0b5c718cd6fabe45468ea1597), [`8145328`](https://github.com/softistx/nxgt-data/commit/814532894f292bde8c4030e5e6e0cdafc3d47eeb)]:
  - @softistx/s3@0.13.0

## 0.3.0

### Minor Changes

- [#344](https://github.com/softistx/nxgt-data/pull/344) [`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The package moved from `@nxgt/image` (npm) to `@softistx/image` on GitHub Packages, private. Nothing in the API changed: replace `@nxgt/image` with `@softistx/image` in your imports and `package.json`, and add the `@softistx` scope to `bunfig.toml` with a token that has `read:packages`. `@nxgt/image` gets no new version.

### Patch Changes

- Updated dependencies [[`6723b89`](https://github.com/softistx/nxgt-data/commit/6723b89036eadc343fecba9287118ea078d246f9)]:
  - @softistx/s3@0.12.0

## 0.2.4

### Patch Changes

- Updated dependencies [[`77b0e74`](https://github.com/softistx/nxgt-data/commit/77b0e745b50f9b6a8c73b3916fd96b5c1d3345c2), [`f2ee0d4`](https://github.com/softistx/nxgt-data/commit/f2ee0d47727a1033de252e954fbb4a62c9d86d8a)]:
  - @nxgt/s3@0.11.0

## 0.2.3

### Patch Changes

- Updated dependencies [[`1f99286`](https://github.com/softistx/nxgt-data/commit/1f99286667ecf6cb91f5bb940788206403ac4d56)]:
  - @nxgt/s3@0.10.0

## 0.2.2

### Patch Changes

- Updated dependencies [[`5684944`](https://github.com/softistx/nxgt-data/commit/5684944b6f7f0aaeb6cb45f5dfc415398e90f04d)]:
  - @nxgt/s3@0.9.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`24cc8a7`](https://github.com/softistx/nxgt-data/commit/24cc8a7d1fdf2442a6d7a15d9752bbce3900553c)]:
  - @nxgt/s3@0.8.0

## 0.2.0

### Minor Changes

- [#271](https://github.com/softistx/nxgt-data/pull/271) [`34b6b00`](https://github.com/softistx/nxgt-data/commit/34b6b00582ffcedfdaa5cbc498b5b47247199d4b) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add `cropFromQuery(params)` and `uploadImage(store, owner, request)`. `cropFromQuery` (main entry) reads the optional square crop from `?x=&y=&size=`: `undefined` when none of the three is present, otherwise a crop where a missing, blank or non-numeric value is `NaN`, which the set refuses as `INVALID_CROP`. `uploadImage` (`@nxgt/image/s3`) checks the request is `image/*` (`UNSUPPORTED_TYPE` otherwise), streams the body into `store.replace` under a fresh `crypto.randomUUID()` id with the query's crop, and returns `{ id, version, variants }`; a body over the byte limit is the usual `TOO_LARGE` `ImageError`.

### Patch Changes

- Updated dependencies [[`d660cb3`](https://github.com/softistx/nxgt-data/commit/d660cb357013b374bb5676f824f52498b61992b7), [`8387457`](https://github.com/softistx/nxgt-data/commit/8387457d014630b80ef287efed972dadf4a4499e)]:
  - @nxgt/s3@0.7.0

## 0.1.1

### Patch Changes

- [#259](https://github.com/softistx/nxgt-data/pull/259) [`ec54cbb`](https://github.com/softistx/nxgt-data/commit/ec54cbbf2ade7a181a6331ecc875e99da6991c00) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Troubleshooting: since `@nxgt/s3` 0.6.0 a bucket's `timeoutMs` bounds each variant `put` that `replace` makes, so a default sized for reads can end a `replace` with `S3Error` `TIMEOUT`. Raise the bucket's default; `replace` takes no per-call deadline.
- Updated dependencies [[`cb2efa4`](https://github.com/softistx/nxgt-data/commit/cb2efa45c73f4be7bc7bcf655f5797aa90c837b4)]:
  - @nxgt/s3@0.6.0

## 0.1.0

### Minor Changes

- [#254](https://github.com/softistx/nxgt-data/pull/254) [`0af54d1`](https://github.com/softistx/nxgt-data/commit/0af54d183a22ab4b338dfbe43d086a30409e87bb) Thanks [@SteveGT96](https://github.com/SteveGT96)! - First version of `@nxgt/image`, for avatar and photo uploads on Bun's own `Bun.Image`, with no required dependency (`@nxgt/s3` is an optional peer, for `@nxgt/image/s3`). It needs Bun 1.4.1 or later: `defineImageSet` throws a `TypeError` on an older Bun, where `Bun.Image` does not exist.
  
  `defineImageSet(options)` returns an image set, which exposes its `sizes`, whose `process(input, { crop })` turns an upload (bytes, a buffer, a `Blob` or a stream) into square WebP variants. `sizes` (default `[256, 64]`), `maxBytes` (5 MiB), `maxPixels` (25 million, a 24 MP phone; the default 5 MiB `maxBytes` refuses most 48 MP JPEGs, which are about 11 MB, so raise both for those), `minSide` (the largest size), `quality` (80) and `concurrency` (2: how many uploads decode at once; the queue behind it is unbounded) are checked when the set is defined, a bad one throwing a `TypeError` that names it. A call peaks at about Bun's decode of the source (4 bytes per pixel) plus the intermediate PNG and the crop square, the crop being read as the PNG streams: a centred crop with the default sizes grows the process by about 17 MB, a 256 px crop on a 25 MP photo by about 150 MB (36 MP: 210 MB, 49 MP: 280 MB), and `sizes: [4096]` on 49 MP by about 0.9 to 1.3 GB (measured on Bun 1.4.3, photo-like JPEGs). Bun 1.4.3 holds each PNG it encodes until a later collection, so `concurrency` is not a hard memory ceiling: 70 sequential small-crop calls climbed to about 720 MB at 25 MP and past 1.6 GB at 36 MP. The crop PNG is encoded off the main thread. A `Blob` of unknown size (Bun's `S3File`) is read through the byte cap.
  
  An upload is refused before anything is stored, with an `ImageError` whose `code` is `TOO_LARGE`, `UNSUPPORTED_TYPE`, `UNDECODABLE`, `TOO_SMALL` or `INVALID_CROP` and whose `reason` (`bytes`, `pixels`, `format`, `heic-unavailable`, `decode`, `dimensions` or `crop`) tells which limit or check refused it: too many bytes or pixels, a format that is not a JPEG, PNG, WebP or HEIC (judged by its first bytes), a HEIC or another format this machine cannot decode, damaged content, a short side under `minSide`. The crop is the centred square unless `crop: { x, y, size }` gives one, in the picture as a person sees it; orientation applies to a JPEG only. A crop that is not whole numbers or does not fit the image is an `ImageError` with the code `INVALID_CROP`, so a handler answers a 4xx. The result is `{ source, variants }`, one `image/webp` square per size in the order of `sizes`, with the ICC profile, EXIF (GPS included) and every other metadata removed.
  
  The subpath `@nxgt/image/s3`: `bindImageStore(set, bucket)` stores the variants in a `@nxgt/s3` bucket whose key takes a `size` beside its other params. `replace(params, input, { crop })` processes the upload, puts every size as `image/webp` and returns `{ version, variants }`, `version` being 16 hex characters of the SHA-256 over the variants' bytes. `remove(params)` deletes every size (a missing object is fine); `presignGet`, `bytes` and `keyFor` take a size, and a size outside the set is a `RangeError` that names the call (`presignGet: size 128 is not one of the set's sizes (256, 64)`). Objects are never public: no `acl` is passed, so bind the bucket without a public default one. A refused upload writes nothing; a failed put deletes only the keys whose put succeeded, never the refused one, and rethrows the first error. Use a fresh id per upload (`crypto.randomUUID()`): replace under the new id, store it, then remove the former id's set.
