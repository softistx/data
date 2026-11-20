---
"@softistx/redis": patch
---

Queue workers recover after Redis restarts with `background` set: a worker replaces its waiting connection once Bun has given it up, instead of emitting `error` about once a second after `onUp` and never waiting on its queue again.
