---
'@softistx/image': minor
---

`renderImage` keeps the ratio when asked: `maxSide` (or `fit: 'inside'` with a `width` and/or `height`) caps the long side without ever enlarging, applies the EXIF orientation first, and `format: 'same'` keeps the upload's format. New `stripImage(input)` re-encodes at the source size with every metadata block dropped. A side over 8192 pixels is a `TOO_LARGE` `ImageError` (`reason: 'dimensions'`), and an out-of-range or inconsistent option is a new `INVALID_OPTIONS` `ImageError` instead of a `TypeError`, so a handler that answers an `ImageError` with a 4xx no longer returns a 500. `renderImage` now always re-encodes from the clean pixels, so an ICC profile (JPEG APP2, PNG `iCCP`, WebP `ICCP`) is dropped too, as documented.
