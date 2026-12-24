---
'@softistx/backup': minor
---

`create`, `restore`, `verify` and `prune` take an `AbortSignal`. An abort ends the call with a `BackupError` of the new code `ABORTED`, the signal's reason as its `cause`, even while a source, a target or a repository does not answer. An aborted backup is normally not listed, but a whole, valid one may stay (a delete refused or failed, a lost lease): check `list()` for the error's `id`. A repository's lock is kept, not renewed, while a manifest put, its removal or a `prune` delete is unanswered. Sources, targets and `Repository.put` receive the signal (`SourceOptions`). Calls without a signal are unchanged.
