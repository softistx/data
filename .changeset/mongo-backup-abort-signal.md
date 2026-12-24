---
'@softistx/mongo-backup': minor
---

`mongoSource` and `mongoTarget` honour the `signal` of `create` and `restore`, also while the server does not answer: cursors and sessions are closed, staging collections and staged files removed. Needs the `@softistx/backup` release that adds the signal.
