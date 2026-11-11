---
"@softistx/image": minor
---

Add `renderPdfFirstPage` on a new `@softistx/image/pdf` subpath: page 1 of a PDF rendered to a JPEG, WebP or PNG thumbnail, with the same inputs, limits and `ImageError` refusals as `renderImage`. It draws with the optional peers `pdfjs-dist` and `@napi-rs/canvas` (prebuilt binaries, no system binary) and encodes with `Bun.Image`; the root entry never imports them. Fixes #390.
