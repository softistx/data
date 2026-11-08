---
'@softistx/image': minor
---

Add `renderImage`: one picture of any ratio from a rectangular `crop` (`{ x, y, width, height }`, in pixels of the upright picture), resized to `width` x `height` without ever enlarging (`TOO_SMALL` otherwise) and encoded as JPEG, WebP or PNG. It shares the set's input types, sniffing, `maxBytes`, `maxPixels`, EXIF orientation, metadata stripping and two-at-a-time decoding, and takes an `AbortSignal`. `defineImageSet` is unchanged.
