---
'@softistx/s3': patch
---

Fix: a put under a deadline sends the content type as `Bun.file` normalises it (lower case, `;charset=utf-8` on a text type), as Bun 1.5 no longer adds the charset to a `Blob`'s type, so it stores the same type as a put without one.
