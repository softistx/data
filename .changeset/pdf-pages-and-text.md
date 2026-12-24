---
'@softistx/image': minor
---

`@softistx/image/pdf` draws any page of a PDF and reads its text layer.

- `renderPdfPage(input, { page, ... })` draws the page asked for, from 1. A page
  the document does not have is an `ImageError` `INVALID_OPTIONS`.
  `renderPdfFirstPage` is unchanged.
- `extractPdfText(input, { maxTextBytes, maxPages, maxBytes, signal })` returns
  `{ text, pages, pagesRead, truncated }`: pages separated by a form feed, text
  capped without cutting a character, and `''` for a PDF with no text layer. It
  needs the optional peer `pdfjs-dist` only.
