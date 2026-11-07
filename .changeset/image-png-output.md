---
'@softistx/image': minor
---

Add a per-set output format: `defineImageSet({ format: 'png' })` makes `image/png` variants, each size encoded once from the decoded upload (never through WebP), and `lossless: true` makes lossless WebP. The default stays lossy WebP at `quality` 80, unchanged. The set gives its `format` (the extension to put in a key) and `contentType`, `ImageVariant` and `StoredVariant` carry it, and `bindImageStore` puts each variant with it. `quality` or `lossless` beside `format: 'png'`, an unknown `format` and a non-boolean `lossless` are `TypeError`s naming the option. New types `ImageFormat` and `ImageContentType`.

**Breaking (types only; no runtime change for an existing set).** The set's types now carry its format: `ImageSet<F>`, `ProcessedImage<F>`, `ImageVariant<F>`, `StoredImage<F>`, `StoredVariant<F>` and `ImageStore<P, F>`, with `F` inferred by `defineImageSet` from `format` (`'webp'` when absent), so `defineImageSet().contentType` is `'image/webp'` and a png set's is `'image/png'`. Each type defaults to either format, so `ImageSet` alone still takes any set. What can break, and how to adapt:

- `interface X extends ImageSetOptions` no longer compiles (TS2312: `ImageSetOptions` is now a union, so that `quality` and `lossless` are refused beside `format: 'png'`). Write `type X = ImageSetOptions & { ... }`.
- A hand-written object typed `ImageSet` (a test double) now needs `format` and `contentType` (TS2741). Add `format: 'webp', contentType: 'image/webp'`, or type it `ImageSet<'webp'>`.
- Code holding an unparameterised `ImageSet`, `ImageVariant`, `ProcessedImage`, `StoredImage`, `StoredVariant` or `ImageStore<P>`, or calling `bindImageStore` or `uploadImage` with only `P` written (`bindImageStore<P>(...)`), sees `contentType` as `'image/webp' | 'image/png'`, so assigning it to `'image/webp'` fails. Let the type be inferred from `defineImageSet` (and both calls' type arguments too), or write `ImageSet<'webp'>` (and so on).
- A mapped type over `ImageSetOptions` (`Omit`, `Pick`, `Partial`) loses the union, so its result is refused by `defineImageSet` (TS2345). Take `ImageSetOptions` as it is, or map each member of the union.
