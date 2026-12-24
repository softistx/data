---
'@softistx/backup': minor
---

`create`, `restore`, `verify` and `prune` take an `AbortSignal`. An abort ends the call with a `BackupError` of the new code `ABORTED`, the signal's reason as its `cause`, even while a source, a target or a repository does not answer; an aborted backup is never listed. Sources, targets and `Repository.put` receive the signal (`SourceOptions`). Calls without a signal are unchanged.
