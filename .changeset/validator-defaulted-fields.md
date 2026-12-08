---
'@softistx/mongo': patch
---

Fix the generated `$jsonSchema` validator listing a field with a `.default()` as required. Adding a defaulted field to an existing collection no longer makes every older document fail updates with `Document failed validation`; the field's type is still checked when present.
