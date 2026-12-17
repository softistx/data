# `@softistx/image` documentation

Avatar and photo uploads on Bun's own `Bun.Image`. Start with the
[README](../README.md); these pages hold the detail.

| Page | Read it when |
| --- | --- |
| [Processing](guide/processing.md) | you turn an upload into WebP or PNG squares: inputs, the output format, limits, the crop (`cropFromQuery`), memory, HEIC |
| [Rendering](guide/rendering.md) | you need one picture of any ratio, a rectangle crop, JPEG, a capped long side (`maxSide`), or only the metadata dropped: `renderImage`, `stripImage` |
| [Thumbnail of a PDF](guide/pdf.md) | you need a preview of page 1 of a PDF: `renderPdfFirstPage` from `@softistx/image/pdf` |
| [Storing](guide/storing.md) | you keep the variants in a `@softistx/s3` bucket and serve them; `uploadImage` for an HTTP route |
| [Troubleshooting](troubleshooting.md) | you have an error message and want its cause |
| [Roadmap](roadmap.md) | you want to know what is next |
