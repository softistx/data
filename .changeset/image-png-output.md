---
'@softistx/image': minor
---

Add a per-set output format: `defineImageSet({ format: 'png' })` makes `image/png` variants, each size encoded once from the decoded upload (never through WebP), and `lossless: true` makes lossless WebP. The default stays lossy WebP at `quality` 80, unchanged. The set gives its `format` (the extension to put in a key) and `contentType`, `ImageVariant` and `StoredVariant` carry it, and `bindImageStore` puts each variant with it. `quality` or `lossless` beside `format: 'png'`, an unknown `format` and a non-boolean `lossless` are `TypeError`s naming the option. New types `ImageFormat` and `ImageContentType`.
