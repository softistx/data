---
'@softistx/backup': patch
---

`s3Repository` and `checkS3Bucket` now send `Content-MD5` with every single
`PUT`, which Amazon S3 and Backblaze B2 require on a bucket with a default
Object Lock retention. A file over 64 MiB goes in parts even when `partSize`
is larger than the file. A single `PUT` the store refuses now rejects with
`s3 repository: a put was refused: <status> <code>`, the error still named
`S3Error` with the store's code in `code`.
