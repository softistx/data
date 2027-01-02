---
'@softistx/backup': minor
---

Backup format 2, with `bindBackup(definition, { format: 2, maxHolders? })`: a backup names the older ones it reads from, and `prune` keeps those instead of the whole chain of parents. `verify` takes `depth: 'light'` with an optional `rotation`, `BackupInfo` gains `format` and `missingHolders`, and a `Repository` may give `listSized`. Format 1 stays the default. Upgrade every reader and pruner before writing format 2; `directorySource` now orders names by their UTF-8 bytes.
