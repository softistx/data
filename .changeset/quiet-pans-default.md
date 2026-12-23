---
'@softistx/mongo': patch
---

Documentation: a field with a default is not filled when a document is read. A
document stored before the field was added comes back without it; the README,
the collections guide and the troubleshooting page say so and show the two ways
to handle it. No behaviour changes.
