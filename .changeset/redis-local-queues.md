---
'@softistx/redis': minor
---

Add `localQueues({ queues })`: the `defineQueue` definitions bound to an in-process scheduler, with no Redis, for a development run, a spec or a single-process app. It gives `{ queues, close() }`, and each `queues.<name>` has the surface of `redis.queues.<name>`: `add` and `addMany` (`id` dedupe, `delay`, `at`, `priority`, `debounce`, `throttle`), `work` (attempts, backoff, `JobError`, timeouts, `job.step`, `job.key`, `idle`, events), `get`, `list`, `counts`, `pause`, `resume`, `retry`, `remove`, `cancel`, `finished`, and static and runtime `schedules` (`every`, `cron` with `timezone`). A queue's `rateLimit` is not applied locally, and nothing is shared with another process. Fixes #400.
