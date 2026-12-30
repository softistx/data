# Troubleshooting

This package throws three errors of its own. `QueueError` is the queue's, in [its own part](#queues) of this page. `GuardError` is the rate limits', quotas' and idempotency's (`TIMEOUT` among its codes, for a call given `timeoutMs`), in
[its own part](#rate-limits-and-idempotency) of this page. `RedisError`, for everything else, has a `code` of
`LOCK_HELD`, `LOCK_LOST`, `INVALID`, `CONNECTION`, `CLOSED`, `URI_CONFLICT` or `PING_TIMEOUT`, and the
key or channel it happened on as `key` — never the value. `CONNECTION`, `CLOSED`, `URI_CONFLICT` and
`PING_TIMEOUT` are about the client rather than one key, so their `key` is
the empty string; it is never the URI, because a connection string holds the
password. Everything else comes from Bun's `RedisClient` as it is.

`defineCache`, `defineChannel`, `defineRedis` and `openRedis` check their
arguments before anything connects (the last two are
[their own part](#wiring-defineredis-and-openredis) of this page), and a URI already connected with other options is a `RedisError` `URI_CONFLICT`
(a `TypeError` before 0.24.0): the first three are mistakes in the code, not something a running
application can handle, and the conflict is one too, to fix rather than to retry.

- **Install and import**
  - [`Cannot find package 'bun'`](#cannot-find-package-bun)
  - [`Cannot find module 'bun' or its corresponding type declarations.`](#cannot-find-module-bun-or-its-corresponding-type-declarations)
  - [`Cannot find module 'zod' or its corresponding type declarations.`](#cannot-find-module-zod-or-its-corresponding-type-declarations)
  - [`Cannot find package 'redis-memory-server'`](#cannot-find-package-redis-memory-server) — importing `@softistx/redis/testing`
  - [`Port 63174 already in use`](#port-63174-already-in-use) — a test server fails to start
  - [The first `startTestRedis` takes minutes, or its `beforeAll` times out](#the-first-starttestredis-takes-minutes-or-its-beforeall-times-out)
- **Types**
  - [`Argument of type 'Date' is not assignable to parameter of type 'string'.`](#argument-of-type-date-is-not-assignable-to-parameter-of-type-string)
- **Configuration**
  - [`defineCache: a cache needs a name, for its keys`](#definecache-a-cache-needs-a-name-for-its-keys)
  - [`defineRawCache: a cache needs a name, for its keys`](#definerawcache-a-cache-needs-a-name-for-its-keys)
  - [`INVALID: ttlMs is 0; it is a whole number of milliseconds above zero`](#invalid-ttlms-is-0-it-is-a-whole-number-of-milliseconds-above-zero)
  - [`definePresence: a presence needs a name, for its keys`](#definepresence-a-presence-needs-a-name-for-its-keys)
  - [`definePresence: "viewers" has a ttl of 0; it must be at least 1 millisecond`](#definepresence-viewers-has-a-ttl-of-0-it-must-be-at-least-1-millisecond)
  - [`presence "…": a member is a non-empty string`](#presence--a-member-is-a-non-empty-string)
  - [`wires the presence named "viewers" twice`](#wires-the-presence-named-viewers-twice)
  - [`INVALID: This member's data does not match the schema`](#invalid-this-members-data-does-not-match-the-schema)
  - [`list` leaves a member out, or `refresh` answers `false`](#list-leaves-a-member-out-or-refresh-answers-false)
  - [`defineChannel: a channel needs a name`](#definechannel-a-channel-needs-a-name)
  - [`defineCache: "user" has a ttl of 0; it is a number of seconds, and must be above zero`](#definecache-user-has-a-ttl-of-0-it-is-a-number-of-seconds-and-must-be-above-zero)
  - [`connectRedis: this URI is already connected with other options. Pass the same options everywhere, or close the first connection.`](#connectredis-this-uri-is-already-connected-with-other-options-pass-the-same-options-everywhere-or-close-the-first-connection)
  - [`connectRedis: every client was closed while this one was connecting.`](#connectredis-every-client-was-closed-while-this-one-was-connecting)
  - [A connect to a port nothing listens on takes about 31 seconds](#a-connect-to-a-port-nothing-listens-on-takes-about-31-seconds)
  - [`RedisError` on every call after a reboot, until the process restarts](#rediserror-on-every-call-after-a-reboot-until-the-process-restarts)
  - [`ping: no answer in 2000ms`](#ping-no-answer-in-2000ms)
- **Runtime**
  - [``The lock "jobs:nightly" is held by somebody else, and this call did not wait for it — pass `wait` ``](#the-lock-jobsnightly-is-held-by-somebody-else-and-this-call-did-not-wait-for-it--pass-wait-)
  - [`The lock "jobs:nightly" is held by somebody else, and 5000ms was not long enough to wait for it`](#the-lock-jobsnightly-is-held-by-somebody-else-and-5000ms-was-not-long-enough-to-wait-for-it)
  - [`The lock "jobs:nightly" expired before its work finished: it ran longer than the 30000ms ttl, so it may have run beside another holder`](#the-lock-jobsnightly-expired-before-its-work-finished-it-ran-longer-than-the-30000ms-ttl-so-it-may-have-run-beside-another-holder)
  - [`This value does not match the schema "user" stores:`](#this-value-does-not-match-the-schema-user-stores)
  - [`This message does not match the schema "orders" carries:`](#this-message-does-not-match-the-schema-orders-carries)
  - [`A message on "orders" does not match its schema:`](#a-message-on-orders-does-not-match-its-schema)
  - [A published message never arrives](#a-published-message-never-arrives)
  - [``channel "room.changed": stream() needs a `key` in its defineChannel``](#channel-roomchanged-stream-needs-a-key-in-its-definechannel)
  - [A keyed stream hears nothing from another process while Redis is down](#a-keyed-stream-hears-nothing-from-another-process-while-redis-is-down)
  - [A keyed stream misses a message published right after it was opened](#a-keyed-stream-misses-a-message-published-right-after-it-was-opened)
  - [`stream: bufferSize is 0; it is a number of messages, a whole number of at least 1`](#stream-buffersize-is-0-it-is-a-number-of-messages-a-whole-number-of-at-least-1)
- **Queues** (`QueueError`, and the `TypeError`s of `defineQueue`, `add`, `work` and `list`)
  - [`defineQueue: a queue needs a name, for its keys`](#definequeue-a-queue-needs-a-name-for-its-keys)
  - [`defineQueue: "my{queue}" has braces; the name is the keys' hash tag, so it cannot hold any`](#definequeue-myqueue-has-braces-the-name-is-the-keys-hash-tag-so-it-cannot-hold-any)
  - [`defineQueue: "a:b" has a colon; job.key joins the queue name, job id and step name with colons, so the name cannot hold one`](#definequeue-ab-has-a-colon-jobkey-joins-the-queue-name-job-id-and-step-name-with-colons-so-the-name-cannot-hold-one)
  - [`defineQueue: "mails" has no schema; a payload is checked against one both ways`](#definequeue-mails-has-no-schema-a-payload-is-checked-against-one-both-ways)
  - [`defineQueue: "mails" has attempts of 0; it is a whole number of runs, and must be at least 1`](#definequeue-mails-has-attempts-of-0-it-is-a-whole-number-of-runs-and-must-be-at-least-1)
  - [`defineQueue: "mails" has a backoff base of 5000ms above its max of 1000ms`](#definequeue-mails-has-a-backoff-base-of-5000ms-above-its-max-of-1000ms)
  - [`defineQueue: "mails" has a lease of 10ms; it is renewed every third of itself, so it must be at least 30ms`](#definequeue-mails-has-a-lease-of-10ms-it-is-renewed-every-third-of-itself-so-it-must-be-at-least-30ms)
  - [`defineQueue: "mails" has a keepCompleted count of -1; it is a whole number of jobs, from 0`](#definequeue-mails-has-a-keepcompleted-count-of--1-it-is-a-whole-number-of-jobs-from-0)
  - [`defineQueue: "mails" lease is "10 minutes"; a duration is a whole number of milliseconds or a string such as '10m'`](#definequeue-mails-lease-is-10-minutes-a-duration-is-a-whole-number-of-milliseconds-or-a-string-such-as-10m)
  - [`defineQueue: "mails" rateLimit has a limit of 0; it is a whole number of requests, and must be at least 1`](#definequeue-mails-ratelimit-has-a-limit-of-0-it-is-a-whole-number-of-requests-and-must-be-at-least-1)
  - [`defineQueue: "mails" rateLimit has a per of 0; it is a whole number of milliseconds, and must be at least 1`](#definequeue-mails-ratelimit-has-a-per-of-0-it-is-a-whole-number-of-milliseconds-and-must-be-at-least-1)
  - [`defineQueue: "mails" rateLimit has a burst of 0; it is a whole number of requests, and must be at least 1`](#definequeue-mails-ratelimit-has-a-burst-of-0-it-is-a-whole-number-of-requests-and-must-be-at-least-1)
  - [`defineQueue: "mails" rateLimit has a burst of 100 and a per of 9007199254741ms; burst × per must be at most 9007199254740 for the script to count exactly`](#definequeue-mails-ratelimit-has-a-burst-of-100-and-a-per-of-9007199254741ms-burst--per-must-be-at-most-9007199254740-for-the-script-to-count-exactly)
  - [`defineQueue: "mails" rateLimit would take longer than ten years to refill from empty (burst × per ÷ limit); check that per is in milliseconds`](#definequeue-mails-ratelimit-would-take-longer-than-ten-years-to-refill-from-empty-burst--per--limit-check-that-per-is-in-milliseconds)
  - [`defineQueue: "mails" has a rateLimit that is not an object; it is { limit, per, burst? }`](#definequeue-mails-has-a-ratelimit-that-is-not-an-object-it-is--limit-per-burst-)
  - [`defineQueue: "mails" has groups that is not an object; it is { concurrency? }`](#definequeue-mails-has-groups-that-is-not-an-object-it-is--concurrency-)
  - [`defineQueue: "mails" has groups concurrency; it is a whole number of jobs per group, at least 1, or left out for no cap`](#definequeue-mails-has-groups-concurrency-it-is-a-whole-number-of-jobs-per-group-at-least-1-or-left-out-for-no-cap)
  - [`add on "mails": group needs groups in defineQueue`](#add-on-mails-group-needs-groups-in-definequeue)
  - [`add on "mails": group is a string of 1 to 256 characters without braces or colons`](#add-on-mails-group-is-a-string-of-1-to-256-characters-without-braces-or-colons)
  - [`add on "mails": the queue was started with no groups and this process has groups { concurrency: 2 }; every process must share groups (drain the queue and delete queue:{mails}:groups:mode to change it)`](#add-on-mails-the-queue-was-started-with-no-groups-and-this-process-has-groups--concurrency-2--every-process-must-share-groups-drain-the-queue-and-delete-queuemailsgroupsmode-to-change-it)
  - [`add on "mails": the queue was started with groups { concurrency: 2 } and this process has groups { concurrency: 3 }; every process must share groups (drain the queue and delete queue:{mails}:groups:mode to change it)`](#add-on-mails-the-queue-was-started-with-groups--concurrency-2--and-this-process-has-groups--concurrency-3--every-process-must-share-groups-drain-the-queue-and-delete-queuemailsgroupsmode-to-change-it)
  - [Every ungrouped queue gains a `queue:{mails}:groups:mode` key](#every-ungrouped-queue-gains-a-queuemailsgroupsmode-key)
  - [`add on "mails": id is a string of 1 to 256 characters without braces, which are a hash tag`](#add-on-mails-id-is-a-string-of-1-to-256-characters-without-braces-which-are-a-hash-tag)
  - [`add on "mails": priority is a whole number from 0 to 1000`](#add-on-mails-priority-is-a-whole-number-from-0-to-1000)
  - [`add on "mails": delay and at say the same thing; give one`](#add-on-mails-delay-and-at-say-the-same-thing-give-one)
  - [`add on "mails": delay is a whole number of milliseconds or a string such as '10m'`](#add-on-mails-delay-is-a-whole-number-of-milliseconds-or-a-string-such-as-10m)
  - [`add on "mails": at is a valid Date`](#add-on-mails-at-is-a-valid-date)
  - [`add on "mails": timeout is at least 1 millisecond, as a whole number or a string such as '10m'`](#add-on-mails-timeout-is-at-least-1-millisecond-as-a-whole-number-or-a-string-such-as-10m)
  - [`add on "mails": debounce and throttle cannot be combined; give one`](#add-on-mails-debounce-and-throttle-cannot-be-combined-give-one)
  - [`add on "mails": debounce and id cannot be combined; the key names the job`](#add-on-mails-debounce-and-id-cannot-be-combined-the-key-names-the-job)
  - [`add on "mails": debounce and delay cannot be combined; wait sets the run time`](#add-on-mails-debounce-and-delay-cannot-be-combined-wait-sets-the-run-time)
  - [`add on "mails": debounce is an object { key, wait }`](#add-on-mails-debounce-is-an-object--key-wait-)
  - [`add on "mails": debounce.key is a string of 1 to 256 characters without braces, which are a hash tag`](#add-on-mails-debouncekey-is-a-string-of-1-to-256-characters-without-braces-which-are-a-hash-tag)
  - [`add on "mails": debounce.wait is at least 1 millisecond, as a whole number or a string such as '10m'`](#add-on-mails-debouncewait-is-at-least-1-millisecond-as-a-whole-number-or-a-string-such-as-10m)
  - [`work on "mails": concurrency is a whole number from 1 to 1000`](#work-on-mails-concurrency-is-a-whole-number-from-1-to-1000)
  - [`list on "mails": offset is a whole number from 0`](#list-on-mails-offset-is-a-whole-number-from-0)
  - [`list on "mails": limit is a whole number from 1 to 1000`](#list-on-mails-limit-is-a-whole-number-from-1-to-1000)
  - [`list on "mails": state is one of waiting, delayed, active, completed, failed`](#list-on-mails-state-is-one-of-waiting-delayed-active-completed-failed)
  - [`add on "mails": the data does not match the schema (invalid_type)`](#add-on-mails-the-data-does-not-match-the-schema-invalid_type)
  - [`retry on "mails": job "receipt:42" is not failed`](#retry-on-mails-job-receipt42-is-not-failed)
  - [`retry on "mails": fresh is true or false`](#retry-on-mails-fresh-is-true-or-false)
  - [`remove on "mails": no job "receipt:42"`](#remove-on-mails-no-job-receipt42)
  - [`remove on "mails": job "receipt:42" is running`](#remove-on-mails-job-receipt42-is-running)
  - [A job's `error` is `INVALID: the stored data does not match the schema`](#a-jobs-error-is-invalid-the-stored-data-does-not-match-the-schema)
  - [A job's `error` is `INVALID: a stored job this package could not have written`](#a-jobs-error-is-invalid-a-stored-job-this-package-could-not-have-written)
  - [`finished on "mails": job "receipt:42" failed`](#finished-on-mails-job-receipt42-failed)
  - [`finished on "mails": job "receipt:42" was canceled`](#finished-on-mails-job-receipt42-was-canceled)
  - [`finished on "mails": job "receipt:42" is not in the queue`](#finished-on-mails-job-receipt42-is-not-in-the-queue)
  - [`finished on "mails": job "receipt:42" did not finish in time`](#finished-on-mails-job-receipt42-did-not-finish-in-time)
  - [`finished on "mails": job "receipt:42" has a result the result schema refuses`](#finished-on-mails-job-receipt42-has-a-result-the-result-schema-refuses)
  - [`finished on "mails": timeout is at least 1 millisecond, as a whole number or a string such as '10m'`](#finished-on-mails-timeout-is-at-least-1-millisecond-as-a-whole-number-or-a-string-such-as-10m)
  - [`defineQueue: "mails" has a timeout of 0ms; it must be at least 1ms, or left out for no limit`](#definequeue-mails-has-a-timeout-of-0ms-it-must-be-at-least-1ms-or-left-out-for-no-limit)
  - [`run on "mails": job "receipt:42" ran past its timeout`](#run-on-mails-job-receipt42-ran-past-its-timeout)
  - [A job's `error` is `TIMEOUT: the attempt ran past its timeout`](#a-jobs-error-is-timeout-the-attempt-ran-past-its-timeout)
  - [`run on "mails": job "receipt:42" lost its lease`](#run-on-mails-job-receipt42-lost-its-lease)
  - [`step on "mails": name is a string of 1 to 128 characters without ":"`](#step-on-mails-name-is-a-string-of-1-to-128-characters-without-)
  - [`step on "mails": step "send" already ran in this attempt`](#step-on-mails-step-send-already-ran-in-this-attempt)
  - [A job's `error` is `INVALID: step on "mails": step "send" returned a value …`](#a-jobs-error-is-invalid-step-on-mails-step-send-returned-a-value-)
  - [A job's `error` is `INVALID: step on "mails": step "send" holds a value the schema refuses`](#a-jobs-error-is-invalid-step-on-mails-step-send-holds-a-value-the-schema-refuses)
  - [`run on "mails": job "receipt:42" lost its lease` from `job.step`](#run-on-mails-job-receipt42-lost-its-lease-from-jobstep)
  - [`run on "mails": job "receipt:42" was aborted because the worker closed`](#run-on-mails-job-receipt42-was-aborted-because-the-worker-closed)
  - [`close on "mails": grace is a whole number of milliseconds or a string such as '10s'`](#close-on-mails-grace-is-a-whole-number-of-milliseconds-or-a-string-such-as-10s)
  - [`progress on "mails": progress is a number from 0 to 100`](#progress-on-mails-progress-is-a-number-from-0-to-100)
  - [`defineQueue: "mails" has a result that is not a schema; a result is checked against one both ways`](#definequeue-mails-has-a-result-that-is-not-a-schema-a-result-is-checked-against-one-both-ways)
  - [A job's `error` is `INVALID: the result does not match the result schema`](#a-jobs-error-is-invalid-the-result-does-not-match-the-result-schema)
  - [A handler keeps running after its job was canceled, timed out or lost](#a-handler-keeps-running-after-its-job-was-canceled-timed-out-or-lost)
  - [`finished` takes up to 5 seconds longer than the job](#finished-takes-up-to-5-seconds-longer-than-the-job)
  - [`queue script reply not recognised: <what>` and `add on "mails": the script answered nothing`](#queue-script-reply-not-recognised-what-and-add-on-mails-the-script-answered-nothing)
  - [`WRONGTYPE Operation against a key holding the wrong kind of value` from a queue](#wrongtype-operation-against-a-key-holding-the-wrong-kind-of-value-from-a-queue)
  - [My worker does nothing](#my-worker-does-nothing)
  - [A job ran twice](#a-job-ran-twice)
  - [A job added with an `id` never runs](#a-job-added-with-an-id-never-runs)
  - [`defineQueue: "mails" schedule "nightly": cron minute: 61 is out of range 0-59`](#definequeue-mails-schedule-nightly-cron-minute-61-is-out-of-range-0-59)
  - [`defineQueue: "mails" schedule "nightly": cron minute: step 0 must be at least 1`](#definequeue-mails-schedule-nightly-cron-minute-step-0-must-be-at-least-1)
  - [`defineQueue: "mails" schedule "nightly": cron hour: range 17-9 is reversed`](#definequeue-mails-schedule-nightly-cron-hour-range-17-9-is-reversed)
  - [`defineQueue: "mails" schedule "nightly": cron month: "foo" is not a value or a name`](#definequeue-mails-schedule-nightly-cron-month-foo-is-not-a-value-or-a-name)
  - [`defineQueue: "mails" schedule "nightly": cron minute: "1/2/3" has more than one "/"`](#definequeue-mails-schedule-nightly-cron-minute-123-has-more-than-one-)
  - [`defineQueue: "mails" schedule "nightly": cron needs five fields (minute hour day-of-month month day-of-week), got 6`](#definequeue-mails-schedule-nightly-cron-needs-five-fields-minute-hour-day-of-month-month-day-of-week-got-6)
  - [`defineQueue: "mails" schedule "nightly": cron needs five fields (minute hour day-of-month month day-of-week), got 1`](#definequeue-mails-schedule-nightly-cron-needs-five-fields-minute-hour-day-of-month-month-day-of-week-got-1)
  - [`defineQueue: "mails" schedule "nightly": cron day of month and day of week: no day of a 400-year cycle matches, so it would never match`](#definequeue-mails-schedule-nightly-cron-day-of-month-and-day-of-week-no-day-of-a-400-year-cycle-matches-so-it-would-never-match)
  - [`defineQueue: "mails" schedule "nightly": timezone "Mars/Base" is not a time zone name Intl accepts, such as "UTC" or "Europe/Paris"`](#definequeue-mails-schedule-nightly-timezone-marsbase-is-not-a-time-zone-name-intl-accepts-such-as-utc-or-europeparis)
  - [`defineQueue: "mails" schedule "nightly" has both cron and every; give one`](#definequeue-mails-schedule-nightly-has-both-cron-and-every-give-one)
  - [`defineQueue: "mails" schedule "nightly" has neither cron nor every; give one`](#definequeue-mails-schedule-nightly-has-neither-cron-nor-every-give-one)
  - [`defineQueue: "mails" schedule "nightly" has a timezone with every; a timezone goes with a cron`](#definequeue-mails-schedule-nightly-has-a-timezone-with-every-a-timezone-goes-with-a-cron)
  - [`defineQueue: "mails" schedule "nightly" is not an object with cron or every, and data`](#definequeue-mails-schedule-nightly-is-not-an-object-with-cron-or-every-and-data)
  - [`defineQueue: "mails" schedule "nightly" has an every under 1 second; it is at least 1s`](#definequeue-mails-schedule-nightly-has-an-every-under-1-second-it-is-at-least-1s)
  - [`defineQueue: "mails" a schedule id is a string of 1 to 256 characters without braces or colons`](#definequeue-mails-a-schedule-id-is-a-string-of-1-to-256-characters-without-braces-or-colons)
  - [`defineQueue: "mails" has 1001 schedules; at most 1000, which is what one sync takes`](#definequeue-mails-has-1001-schedules-at-most-1000-which-is-what-one-sync-takes)
  - [`bindQueue: "mails" has schedules that are not the ones defineQueue resolves`](#bindqueue-mails-has-schedules-that-are-not-the-ones-definequeue-resolves)
  - [`defineQueue: "mails" schedule "nightly" data does not match the schema (invalid_type)`](#definequeue-mails-schedule-nightly-data-does-not-match-the-schema-invalid_type)
  - [`schedules.upsert on "mails": "nightly" belongs to the definition; change it in defineQueue`](#schedulesupsert-on-mails-nightly-belongs-to-the-definition-change-it-in-definequeue)
  - [`schedules.remove on "mails": no schedule "nightly"`](#schedulesremove-on-mails-no-schedule-nightly)
  - [`add on "mails": id cannot start with "schedule:", which names scheduled occurrences`](#add-on-mails-id-cannot-start-with-schedule-which-names-scheduled-occurrences)
  - [My schedule does not fire](#my-schedule-does-not-fire)
  - [`ERR the definition set holds more than 2000 ids`](#err-the-definition-set-holds-more-than-2000-ids)
- **Wiring** (`defineRedis` and `openRedis`)
  - [`Property 'users' does not exist on type 'never'.`](#property-users-does-not-exist-on-type-never)
  - [`Property 'users' does not exist on type 'CacheScope<Record<never, never>>'.`](#property-users-does-not-exist-on-type-cachescoperecordnever-never)
  - [`Property 'login' does not exist on type 'LimitScope<Record<never, never>>'.`](#property-login-does-not-exist-on-type-limitscoperecordnever-never)
  - [`defineRedis: instance "default" has neither uri nor client. Give it one.`](#defineredis-instance-default-has-neither-uri-nor-client-give-it-one)
  - [`defineRedis: instance "default" has both uri and client. Pass the URI to connect to, or the client you already opened.`](#defineredis-instance-default-has-both-uri-and-client-pass-the-uri-to-connect-to-or-the-client-you-already-opened)
  - [`defineRedis: instance "default" has clientOptions beside a client. The client was opened with its own; pass a uri, or drop the options.`](#defineredis-instance-default-has-clientoptions-beside-a-client-the-client-was-opened-with-its-own-pass-a-uri-or-drop-the-options)
  - [`defineRedis: instance "default" has an empty prefix. Leave it out, or give it a name.`](#defineredis-instance-default-has-an-empty-prefix-leave-it-out-or-give-it-a-name)
  - [`defineRedis: instance "default" wires no cache, no channel, no rate limit, no idempotency, no queue and no presence. Pass the module that exports them, or drop the instance.`](#defineredis-instance-default-wires-no-cache-no-channel-no-rate-limit-no-idempotency-no-queue-and-no-presence-pass-the-module-that-exports-them-or-drop-the-instance)
  - [`openRedis: instance "main" wires no cache, no channel, no rate limit, no idempotency, no queue and no presence. …`](#defineredis-instance-default-wires-no-cache-no-channel-no-rate-limit-no-idempotency-no-queue-and-no-presence-pass-the-module-that-exports-them-or-drop-the-instance) — the same, from `openRedis`
  - [`defineRedis: instance "default" wires the cache named "user" twice, under "users" and "people". They would share every key in Redis. Export one of them, or give it a name of its own.`](#defineredis-instance-default-wires-the-cache-named-user-twice-under-users-and-people-they-would-share-every-key-in-redis-export-one-of-them-or-give-it-a-name-of-its-own)
  - [`defineRedis: instance "default" wires the rate limit named "login" twice, …` (and `wires the idempotency named …`, `wires the channel named …`)](#defineredis-instance-default-wires-the-cache-named-user-twice-under-users-and-people-they-would-share-every-key-in-redis-export-one-of-them-or-give-it-a-name-of-its-own)
  - [`defineRedis: instance "default" wires the cache "users" and the rate limit "login" under one name, "user". They would share every key in Redis. Give one of them a name of its own.`](#defineredis-instance-default-wires-the-cache-users-and-the-rate-limit-login-under-one-name-user-they-would-share-every-key-in-redis-give-one-of-them-a-name-of-its-own)
  - [``defineRedis: `instances` is empty. Give it one, or write the single instance as the configuration itself.``](#defineredis-instances-is-empty-give-it-one-or-write-the-single-instance-as-the-configuration-itself)
  - [`openRedis: instance "main" has neither uri nor client. Give it one.`](#openredis-instance-main-has-neither-uri-nor-client-give-it-one)
  - [`defineRedis: instance "default" wires the queue named "mails" twice, under "mails" and "outbox". They would share every key in Redis. Export one of them, or give it a name of its own.`](#defineredis-instance-default-wires-the-queue-named-mails-twice-under-mails-and-outbox-they-would-share-every-key-in-redis-export-one-of-them-or-give-it-a-name-of-its-own)
  - [`defineRedis: instance "default" wires the cache "users" and the queue "mails" under one name, "mail". One name means one thing on an instance. Give one of them a name of its own.`](#defineredis-instance-default-wires-the-cache-users-and-the-queue-mails-under-one-name-mail-one-name-means-one-thing-on-an-instance-give-one-of-them-a-name-of-its-own)
  - [`defineRedis: instance "default" has a prefix with braces, and it wires queues; a queue's name is its keys' hash tag, so the prefix in front of it cannot hold any.`](#defineredis-instance-default-has-a-prefix-with-braces-and-it-wires-queues-a-queues-name-is-its-keys-hash-tag-so-the-prefix-in-front-of-it-cannot-hold-any)
  - [`add on "mails": the Redis is closed`](#add-on-mails-the-redis-is-closed) — also `addMany` and `finished`
  - [`work on "mails": the Redis is closing`](#work-on-mails-the-redis-is-closing)
  - [`finished on "mails": job "receipt:42" was pending when the Redis closed`](#finished-on-mails-job-receipt42-was-pending-when-the-redis-closed)
  - [`close: grace is not a duration; a duration is a whole number of milliseconds or a string such as '10m'`](#close-grace-is-not-a-duration-a-duration-is-a-whole-number-of-milliseconds-or-a-string-such-as-10m)
  - [`cache: this Redis holds 2 Redis instances, and this call lives on one. Name it, as { on: 'cache' }.`](#cache-this-redis-holds-2-redis-instances-and-this-call-lives-on-one-name-it-as--on-cache-)
  - [`lock: this Redis has no instance named "events". It wires "cache", "pubsub".`](#lock-this-redis-has-no-instance-named-events-it-wires-cache-pubsub)
  - [A key, a channel or a lock is not where you expect it in `redis-cli`](#a-key-a-channel-or-a-lock-is-not-where-you-expect-it-in-redis-cli)
  - [Every rate limit starts full again, or a retried request ran twice, after moving to the wired guards](#every-rate-limit-starts-full-again-or-a-retried-request-ran-twice-after-moving-to-the-wired-guards)
  - [The process does not exit, or the connection count climbs](#the-process-does-not-exit-or-the-connection-count-climbs)
  - [A client the configuration handed in is still open after `redis.close()`](#a-client-the-configuration-handed-in-is-still-open-after-redisclose)
- **Rate limits and idempotency** (`GuardError`)
  - *Configuration*
    - [`defineRateLimit: a rate limit needs a name, for its keys`](#defineratelimit-a-rate-limit-needs-a-name-for-its-keys)
    - [`defineRateLimit: "login" has no key function; it builds the rest of the key from the params`](#defineratelimit-login-has-no-key-function-it-builds-the-rest-of-the-key-from-the-params)
    - [`defineRateLimit: "login" has a limit of 0; it is a whole number of requests, and must be at least 1`](#defineratelimit-login-has-a-limit-of-0-it-is-a-whole-number-of-requests-and-must-be-at-least-1)
    - [`defineRateLimit: "login" has a per of 0.5; it is a whole number of milliseconds, and must be at least 1`](#defineratelimit-login-has-a-per-of-05-it-is-a-whole-number-of-milliseconds-and-must-be-at-least-1)
    - [`defineRateLimit: "login" has a burst of 0; it is a whole number of requests, and must be at least 1`](#defineratelimit-login-has-a-burst-of-0-it-is-a-whole-number-of-requests-and-must-be-at-least-1)
    - [`defineRateLimit: "archive" has a burst of 1000000 and a per of 31536000000ms; burst × per must be at most 9007199254740 for the script to count exactly`](#defineratelimit-archive-has-a-burst-of-1000000-and-a-per-of-31536000000ms-burst--per-must-be-at-most-9007199254740-for-the-script-to-count-exactly)
    - [`defineRateLimit: "login" would take longer than ten years to refill from empty (burst × per ÷ limit); check that per is in milliseconds`](#defineratelimit-login-would-take-longer-than-ten-years-to-refill-from-empty-burst--per--limit-check-that-per-is-in-milliseconds)
    - [`defineIdempotency: an idempotent operation needs a name, for its keys`](#defineidempotency-an-idempotent-operation-needs-a-name-for-its-keys)
    - [`defineIdempotency: "orders.create" has no key function; it builds the rest of the key from the params`](#defineidempotency-orderscreate-has-no-key-function-it-builds-the-rest-of-the-key-from-the-params)
    - [`defineIdempotency: "orders.create" has a ttl of 0.5; it is a whole number of seconds, and must be at least 1`](#defineidempotency-orderscreate-has-a-ttl-of-05-it-is-a-whole-number-of-seconds-and-must-be-at-least-1)
    - [`defineIdempotency: "orders.create" has a lease of 0; it is a whole number of milliseconds, and must be at least 1`](#defineidempotency-orderscreate-has-a-lease-of-0-it-is-a-whole-number-of-milliseconds-and-must-be-at-least-1)
    - [`defineIdempotency: "orders.create" has no schema; a stored result is checked against one both ways`](#defineidempotency-orderscreate-has-no-schema-a-stored-result-is-checked-against-one-both-ways)
  - *Runtime: rate limits*
    - [`enforce on "login": the limit of 5 per 60000ms is spent; retryAfter says when to try again`](#enforce-on-login-the-limit-of-5-per-60000ms-is-spent-retryafter-says-when-to-try-again)
    - [`consume on "login": a cost must be a whole number from 1 to the burst of 5`](#consume-on-login-a-cost-must-be-a-whole-number-from-1-to-the-burst-of-5)
    - [`peek on "login": a cost must be a whole number from 0 to the burst of 5`](#peek-on-login-a-cost-must-be-a-whole-number-from-0-to-the-burst-of-5)
    - [`consume on "login": Redis did not answer within 200ms; the script may still run, and count this cost`](#consume-on-login-redis-did-not-answer-within-200ms-the-script-may-still-run-and-count-this-cost) (and `peek on "login": … nothing was counted`)
    - [`consume on "login": timeoutMs is a whole number of milliseconds, 1 or more`](#consume-on-login-timeoutms-is-a-whole-number-of-milliseconds-1-or-more) (and `enforce`, `peek`, `run`)
    - [`consumeRateLimit` errors: a bad policy, `cost`, `timeoutMs` or a spent deadline](#consumeratelimit-errors-a-bad-policy-cost-timeoutms-or-a-spent-deadline)
    - [A limit allows more than `limit` requests in its first `per`](#a-limit-allows-more-than-limit-requests-in-its-first-per)
    - [A limit barely limits anything](#a-limit-barely-limits-anything)
    - [Every limited caller has to wait much longer than `per`](#every-limited-caller-has-to-wait-much-longer-than-per)
    - [`WRONGTYPE Operation against a key holding the wrong kind of value`](#wrongtype-operation-against-a-key-holding-the-wrong-kind-of-value)
  - *Runtime: quotas*
    - [`enforce on "ai.cap": the cap of 200 is spent for this window; retryAfter says when it ends`](#enforce-on-aicap-the-cap-of-200-is-spent-for-this-window-retryafter-says-when-it-ends)
    - [`reserve on "ai.cap": a cost must be a whole number from 1 to the cap of 200`](#reserve-on-aicap-a-cost-must-be-a-whole-number-from-1-to-the-cap-of-200)
    - [`defineQuota: "ai.cap" has a cap of 0; it is a whole number of units, and must be at least 1`](#definequota-aicap-has-a-cap-of-0-it-is-a-whole-number-of-units-and-must-be-at-least-1) (also `window`, `name`, `key`)
    - [`reserve on "ai.cap": Redis did not answer within 200ms; the script may still run, and count this cost`](#reserve-on-aicap-redis-did-not-answer-within-200ms-the-script-may-still-run-and-count-this-cost) (and `release`)
  - *Runtime: idempotency*
    - [`run on "orders.create": the same key is still running; retryAfter is when its lease lapses unless renewed`](#run-on-orderscreate-the-same-key-is-still-running-retryafter-is-when-its-lease-lapses-unless-renewed)
    - [`run on "orders.create": this key was first used with a different fingerprint; a repeat must send the same request`](#run-on-orderscreate-this-key-was-first-used-with-a-different-fingerprint-a-repeat-must-send-the-same-request)
    - [`run on "orders.create": the result does not match the schema, so it was not stored (invalid_type)`](#run-on-orderscreate-the-result-does-not-match-the-schema-so-it-was-not-stored-invalid_type)
    - [`run on "orders.create": the result does not match the schema once stored as JSON, so it was not stored (invalid_type)`](#run-on-orderscreate-the-result-does-not-match-the-schema-once-stored-as-json-so-it-was-not-stored-invalid_type)
    - [`run on "orders.create": the result has no JSON form, so it was not stored`](#run-on-orderscreate-the-result-has-no-json-form-so-it-was-not-stored)
    - [`run on "orders.create": the stored result no longer matches the schema, and the work was not run again (invalid_type)`](#run-on-orderscreate-the-stored-result-no-longer-matches-the-schema-and-the-work-was-not-run-again-invalid_type)
    - [`run on "orders.create": the stored record is not one this package wrote, and the work was not run again`](#run-on-orderscreate-the-stored-record-is-not-one-this-package-wrote-and-the-work-was-not-run-again)
    - [`run on "orders.create": the key was taken from this run before it finished (forgotten, or its lease of 30000ms went unrenewed), so a repeat may have run it too; its result was not stored`](#run-on-orderscreate-the-key-was-taken-from-this-run-before-it-finished-forgotten-or-its-lease-of-30000ms-went-unrenewed-so-a-repeat-may-have-run-it-too-its-result-was-not-stored)
    - [`run: a fingerprint is a string or an ArrayBufferView, such as the raw body`](#run-a-fingerprint-is-a-string-or-an-arraybufferview-such-as-the-raw-body)
    - [`run on "orders.create": wait is a whole number of milliseconds, 0 or more`](#run-on-orderscreate-wait-is-a-whole-number-of-milliseconds-0-or-more)
    - [`run on "orders.create": timeoutMs is a whole number of milliseconds, 1 or more`](#run-on-orderscreate-timeoutms-is-a-whole-number-of-milliseconds-1-or-more)
    - [``run on "orders.create": Redis did not answer within 500ms; `work` was not called; a key it took is released``](#run-on-orderscreate-redis-did-not-answer-within-500ms-work-was-not-called-a-key-it-took-is-released)
    - [``run on "orders.create": Redis did not answer within 500ms; `work` ran, and its result may or may not be stored: …``](#run-on-orderscreate-redis-did-not-answer-within-500ms-work-ran-and-its-result-may-or-may-not-be-stored-a-repeat-replays-it-if-it-was-or-runs-work-again-once-the-lease-lapses)
    - [The same request ran twice](#the-same-request-ran-twice)
    - [`WRONGTYPE Operation against a key holding the wrong kind of value`](#wrongtype-operation-against-a-key-holding-the-wrong-kind-of-value) — a key that is not a hash; the entry is under rate limits
  - *Runtime: Redis itself*
    - [`Connection closed`](#connection-closed)

## Install and import

### `Cannot find package 'bun'`

**When:** importing `@softistx/redis` under Node — the full line names the file it
was imported from.
**Why:** the client is Bun's own `RedisClient`, which is why there is no
driver to install and why this package does not run on Node. Measured on Node
22.
**Fix:**

```sh
bun run ./src/index.ts   # Bun 1.4 or later
```

### `Cannot find module 'bun' or its corresponding type declarations.`

**When:** typechecking, on the first file that imports `@softistx/redis`.
**Why:** the shipped declarations import `RedisClient` and `RedisOptions`
from `bun`, so your project needs Bun's types. They are not a dependency of
this package.
**Fix:**

```sh
bun add -d @types/bun
```

`zod` `>=4.6.5 <5` is a required peer for the same kind of reason: a cache
and a channel are described by your schema, so it has to be the copy this
package parses with.

### `Cannot find module 'zod' or its corresponding type declarations.`

**When:** typechecking, reported in this package's own declarations
(`dist/idempotency/types.d.ts` and its neighbours), in a project where `zod`
is not installed — peers turned off (`peer = false` under `[install]` in
`bunfig.toml`), or an installer that leaves peers out. Bun installs a missing
peer by itself otherwise. Running the code does not fail: nothing in it
loads `zod`.
**Why:** `zod` is a required peer, for the **types** only: every
import of it in this package is `import type`, so nothing loads it at run
time — `run` calls the `safeParseAsync` of the schema you pass. The shipped
declarations name `z.ZodType`, `z.input` and `z.output`, so only `tsc` looks
for the module. With `skipLibCheck: true` it does not report it at all: the
zod types become `any`, a `schema` of any value compiles, and `run`'s
`value` is typed `any`.
**Fix:** install it beside the package, so your schemas and its
declarations resolve the same copy:

```sh
bun add zod
```

### `Cannot find package 'redis-memory-server'`

**When:** importing `@softistx/redis/testing` — the full line ends `from
'…/node_modules/@softistx/redis/dist/testing/index.js'` — in a project that has
not installed `redis-memory-server`. Measured on Bun 1.4.2; the root
`@softistx/redis` loads without it.
**Why:** it is an **optional** peer, used by that subpath alone, so that an
application which never imports `/testing` never installs a package that
compiles Redis. Nothing installs it for you.
**Fix:** add it where your suites run, as a devDependency:

```sh
REDISMS_DISABLE_POSTINSTALL=1 bun add -d redis-memory-server
```

`REDISMS_DISABLE_POSTINSTALL=1` skips its postinstall, which would build the
*latest* Redis — a binary `startTestRedis` does not use.

### `Port 63174 already in use`

**When:** `startTestRedis` (or another in-memory server) starts while other
suites start on the same machine. Before 0.18 for `startTestRedis`.
**Why:** the port is chosen free, released, then given to the server; another
process can take it in between.
**Fix:** `startTestRedis` retries by itself. For another server, wrap its start:
`await retryOnBusyPort(() => MongoMemoryReplSet.create())`, imported from
`@softistx/redis/testing`.

### The first `startTestRedis` takes minutes, or its `beforeAll` times out

**When:** the first suite on a machine, or every CI run without a cache.
**Why:** neither redis/redis nor valkey publishes a prebuilt binary, so
`startTestRedis` **compiles** the pinned version from source the first time:
about two minutes, then 23 ms a start once it is cached in `downloadDir`.
Inside a hook, the build runs against the hook's timeout.
**Fix:** build before the suite, in a script your `test` runs first, and
cache the folder in CI (`node_modules/.cache/redis-memory-server` by
default, or the `downloadDir` you pass to both calls):

```ts
// test/redis.ts — "test": "bun run test/redis.ts && bun test"
import { buildTestRedis } from '@softistx/redis/testing';
console.log(await buildTestRedis());
```

Or point `$REDIS_BIN` at a `redis-server` you already have — a system one —
and nothing is built.

## Types

### `Argument of type 'Date' is not assignable to parameter of type 'string'.`

**When:** typechecking, after upgrading to 0.3.0, on a cache whose schema
transforms one type into another — here `z.string().transform((s) => new
Date(s))`. It is `TS2345` on `set`, and it comes in two other forms:

```
// a `remember` loader that returns the output — TS2322
Type 'Promise<Date>' is not assignable to type 'string | Promise<string>'.
  Type 'Promise<Date>' is not assignable to type 'Promise<string>'.
    Type 'Date' is not assignable to type 'string'.

// a two-argument `BoundCache<P, ValueOf<D>>` annotation — TS2322
Type 'BoundCache<string, Date, string>' is not assignable to type 'BoundCache<string, Date, Date>'.
  Type 'string' is not assignable to type 'Date'.
```

**Why:** since 0.3.0 `set` and a loader take what the schema **accepts** —
`z.input`, the string — while `get` and `remember` return what it gives back,
`z.output`, the `Date`. A value read back is not a valid input when the
transform changed its type. Where input and output overlap, as with
`z.string().transform((s) => (s === '' ? null : s))`, the two-argument
annotation still compiles, and only a read-back value passed to `set` fails,
as `Argument of type 'string | null' is not assignable to parameter of type
'string'.`

**Fix:** pass the input, and name it with `InputOf` where you annotate:

```ts
import { z } from 'zod';
import {
	type BoundCache,
	bindCache,
	connectRedis,
	defineCache,
	type InputOf,
	type ParamsOf,
	type ValueOf,
} from '@softistx/redis';

const seenCache = defineCache({
	name: 'seen',
	key: (id: string) => id,
	ttl: 60,
	schema: z.string().transform((s) => new Date(s)),
});

type Seen = BoundCache<
	ParamsOf<typeof seenCache>,
	ValueOf<typeof seenCache>,
	InputOf<typeof seenCache>
>;

const redis = await connectRedis(process.env.REDIS_URL!);
const seen: Seen = bindCache(redis.client, seenCache);

// Wherever the raw value comes from: the string the schema accepts.
const loadRaw = async (_id: string): Promise<string> => '2026-09-22T10:00:00Z';
const raw = await loadRaw('u1');

await seen.set('u1', raw);                            // the string, not the Date
await seen.remember('u1', () => loadRaw('u1'));       // the loader returns the input too
```

## Configuration

### `defineCache: a cache needs a name, for its keys`

**When:** at `defineCache`, with an empty `name`.
**Why:** the name is the prefix of every key this cache writes
(`<name>:<key>`), so an empty one would scatter values across the keyspace.
**Fix:**

```ts
export const users = defineCache({ name: 'user', key: (id: string) => id, ttl: 300, schema });
```

### `defineChannel "…": onNoLocalReader: 'drop' needs fallback: 'local'`

**When:** at `defineChannel`, with `onNoLocalReader: 'drop'` and no
`fallback: 'local'` (or with a value other than `'throw'` or `'drop'`, which
reads `onNoLocalReader is 'throw' or 'drop'`). A plain `TypeError`.
**Why:** `onNoLocalReader` only says what the local fallback does when no
stream here reads the key; without the fallback there is nothing to drop to.
**Fix:**

```ts
defineChannel({ name: 'run.event', schema, key, fallback: 'local', onNoLocalReader: 'drop' });
```

### `defineRawCache: a cache needs a name, for its keys`

**When:** at `defineRawCache`, with an empty `name`.
**Why:** the name prefixes every key (`<name>:<key>`), as for `defineCache`.
**Fix:**

```ts
export const pages = defineRawCache({ name: 'page' });
```

### `INVALID: ttlMs is 0; it is a whole number of milliseconds above zero`

**When:** at `set` on a raw cache, as a `RedisError` with `code: 'INVALID'`;
nothing is written.
**Why:** `ttlMs` is Redis's `PX`: milliseconds, a whole number above zero.
`0`, a negative, a fraction and `NaN` are refused rather than becoming an
entry that never expires.
**Fix:** pass milliseconds, or leave `ttlMs` out for no expiry:

```ts
await pages.set('home', html, { ttlMs: 60_000 }); // one minute
await pages.set('config', 'v1');                  // never expires
```

### `definePresence: a presence needs a name, for its keys`

**When:** at `definePresence`, with an empty `name`.
**Why:** the name is the prefix of every key the set writes
(`{<name>:<key>}:z` and `:h`).
**Fix:** give it one, as `definePresence({ name: 'viewers', key, ttl: '30s', schema })`.

### `definePresence: "viewers" has a ttl of 0; it must be at least 1 millisecond`

**When:** at `definePresence`, or at a `join` with `{ ttl: 0 }` (then
`presence "…": a ttl of 0 would add a member that has already lapsed`). A
malformed value reads `… ttl is "5x"; a duration is a whole number of
milliseconds or a string such as '10m'`.
**Why:** a presence `ttl` is a `Duration`, in **milliseconds** when a number —
unlike a cache's, which is seconds.
**Fix:** `ttl: '30s'` or `ttl: 30_000`.

### `presence "…": a member is a non-empty string`

**When:** at `join`, `refresh` or `leave`, with an empty or non-string member
(an id read from a session that was not set).
**Fix:** pass the user's id: `join(params, user.id, data)`.

### `wires the presence named "viewers" twice`

**When:** at `defineRedis` or `openRedis`, when one presence definition is
exported under two names of the module.
**Why:** both would write the same keys.
**Fix:** export it once, or give the second its own `name`.

### `INVALID: This member's data does not match the schema`

**When:** at `join`, a `RedisError` with `code: 'INVALID'`; nothing is written.
**Why:** `data` does not match the definition's schema.
**Fix:** pass what the schema accepts, or change the schema.

### `list` leaves a member out, or `refresh` answers `false`

**When:** a member you expect is not in `list`, or `refresh` returns `false`.
**Why:** it lapsed (no `join` or `refresh` within its ttl, e.g. a heartbeat
slower than the ttl or a paused process), or its stored data no longer matches
the schema after a deploy that changed it.
**Fix:** heartbeat at about a third of the ttl, and `join` again when
`refresh` is `false`.

### `defineChannel: a channel needs a name`

**When:** at `defineChannel`, with an empty `name` — usually a name read from
the environment that was not set.
**Why:** the name **is** the Redis channel `publish` and `subscribe` talk on,
and there is no channel to talk on when it is empty. A plain `TypeError`:
nothing has connected yet.
**Fix:**

```ts
import { defineChannel } from '@softistx/redis';
import { z } from 'zod';

export const orders = defineChannel({
	name: 'orders',
	schema: z.object({ id: z.string(), total: z.number() }),
});
```

A channel takes no `ttl` — a message is not kept, so there is nothing to
expire, and the `ttl?: never` in its type is what stops a cache definition
from being published on by mistake.

### `defineCache: "user" has a ttl of 0; it is a number of seconds, and must be above zero`

**When:** at `defineCache`.
**Why:** a cache's `ttl` is Redis's `EX`, in **seconds**. A lock's is its
`PX`, in **milliseconds**, because a lock's deadline is usually well under a
second's resolution — mixing the two up is what this check catches.
**Fix:**

```ts
defineCache({ name: 'user', key, ttl: 300, schema });       // 5 minutes
await withLock(client, 'invoices:nightly', work, { ttl: 60_000 }); // 60 seconds
```

### `connectRedis: this URI is already connected with other options. Pass the same options everywhere, or close the first connection.`

**When:** a second `connectRedis` for the same URI with different options.
It rejects with a `RedisError` of code `URI_CONFLICT` and an empty `key`
(`error instanceof RedisError && error.code === 'URI_CONFLICT'`); it was a `TypeError` before 0.24.0.
**Why:** one client is shared per URI, and the options are compared by value.
The URI is deliberately left out of the message: it may carry a password.
The usual way in is a start-up health check with `autoReconnect: false` beside
an application `connectRedis(url)`.
**Fix:**

```ts
// the same options everywhere…
await connectRedis(url, { autoReconnect: false });
// …or close the check's connection before the application connects
```

### `connectRedis: every client was closed while this one was connecting.`

**When:** at shutdown, when `closeRedis()` ran while something was still
connecting.
**Why:** the shared client being waited for is gone, so the connect rejects
rather than handing back a dead one. A `RedisError` with
`code: 'CONNECTION'` since 0.2.0 — it was a bare `Error` before — and its
`key` is empty: it is about the client, and the URI is never printed.
Redis's own refusal to connect is Bun's error, and reaches you unchanged.
**Fix:**

```ts
await connection.close(); // give back one holder; closeRedis() takes every client away
```

It is the one failure worth retrying — the connect raced the shutdown, the
URI is fine — so a worker that reconnects can tell it apart:

```ts
import { RedisError } from '@softistx/redis';

try {
	return await connectRedis(url);
} catch (error) {
	if (error instanceof RedisError && error.code === 'CONNECTION') {
		return await connectRedis(url); // a fresh client, once the close is done
	}
	throw error;
}
```

### A connect to a port nothing listens on takes about 31 seconds

**When:** `connectRedis` against a Redis that is not there, with
`connectionTimeout` set. No error for half a minute.
**Why:** measured on Bun 1.4: the client reconnects by default, and
`connectionTimeout` does not bound the whole attempt — the rejection comes
after roughly 31 seconds.
**Fix:**

```ts
await connectRedis(url, { autoReconnect: false }); // fails fast, for a health check
```

### `RedisError` on every call after a reboot, until the process restarts

**When:** the application started before Redis (a host reboot starts every
container at once and ignores `depends_on`), with an unconnected client handed
to `openRedis` and `client.connect()` called in the background. Every queue
worker and rate-limit call then fails with `RedisError` (Bun's "Connection has
failed") even though Redis is up. The same happens when Redis restarts, or
the network drops, for longer than `maxRetries` allows while the application runs.
**Why:** Bun's client retries only `maxRetries` times (about 30 to 40 s with the defaults) and then stays closed for good (`ERR_REDIS_CONNECTION_CLOSED`); a Redis
that comes up later is never reached.
**Fix:** drop your own `client.connect()` and let `openRedis` connect in the
background, retrying with a capped backoff after Bun's retries run out, for as
long as it takes (since 0.15.0). The same retry covers a connection that drops
after it was established, for example a Redis restarted for longer than
`maxRetries` allows (since 0.16.0, `onDown` and `onUp` once per outage):

```ts
const client = new RedisClient(url, { enableOfflineQueue: false });
const redis = await openRedis(
	defineRedis({ client, limits, queues, background: { onDown: log } }),
);
```

A client used without `openRedis` takes `connectInBackground(client, { onDown })`.
Calls still fail at once while Redis is down; they work again with no restart.

### Queue workers emit `error` every second after Redis comes back

**When:** `background` is set, Redis restarts (or the network drops) for longer
than `maxRetries` allows, and `onUp` fires: rate limits work again, but each
running `work()` worker emits `error` (a `RedisError`, "Connection has failed")
about once a second and never waits on its queue again. Up to 0.24.0.
**Why:** an idle worker blocks on a connection of its own, a duplicate of the
client. The background reconnect re-opens the client only; the duplicate had
given up after its own `maxRetries` and stayed closed.
**Fix:** upgrade to 0.24.1 or later: a worker replaces a waiting connection
that is no longer connected, so it waits and takes jobs again once Redis is
back. On an older version, close the workers and start them again from `onUp`.

### Nothing listens on the Redis a development run points at

**When:** no Redis is configured (a development run, a spec), and a channel's
`stream(key)` is bound to a client of an address nothing serves: the subscribe
retries for about 30 s, and `publish` only reaches this process through
`fallback: 'local'`.
**Why:** a Redis client needs a server; the in-process fallback is a recovery
path, not a mode.
**Fix:** bind the definitions to the in-process transport instead:

```ts
import { localChannels } from '@softistx/redis';
import * as channels from './channels';

const local = localChannels({ channels });
// use local.channels.<name>.publish / stream(key); local.close() on shutdown
```

### `has background beside a uri`

**When:** an instance has both `uri` and `background`.
**Why:** a `uri` is awaited until Redis answers, so there is nothing to retry in the background.
**Fix:** pass an unconnected `client` with `background`, or drop the option.

### `connectInBackground: backoff.initialMs is not a pause`

**When:** `backoff.initialMs` or `backoff.maxMs` is 0, negative, a fraction or `NaN`.
**Why:** a pause of 0 would retry in a tight loop while Redis is down.
**Fix:** use whole milliseconds, at least 1 (`maxMs` below `initialMs` is raised to `initialMs`).

### `ping: no answer in 2000ms`

**When:** `connection.ping()`, when `PING` did not come back within the
timeout — 2000 ms by default, or the `timeoutMs` passed. It is **not thrown**:
a health check reports rather than fails, so the message arrives as the
`error` of `{ ok: false, error }`, usually noticed in a log line or a `/health`
body.
**Why:** the client is connected but the round trip did not finish in time —
Redis is busy on a long command, the link is slow, or the server went away
without the socket noticing yet. Since 0.2.0 it is a `RedisError` with
`code: 'PING_TIMEOUT'` and an empty `key`, so the `error` a health check
reports carries a code to log rather than a sentence to match.
**Fix:**

```ts
const health = await connection.ping({ timeoutMs: 500 });
if (!health.ok) return serviceUnavailable(); // `health.error` is what to log
return { ok: true, latencyMs: health.latencyMs };
```

`PingResult` is a union: `ok: true` carries `latencyMs`, `ok: false` carries
`error`. A timeout leaves the connection usable; it says nothing was answered
in time, not that the client is gone.

## Runtime

### `subscriber.subscribe: this createRawSubscriber was closed; create another one to listen again`

**When:** `subscriber.subscribe(name, handler)` after `subscriber.close()`.
**Why:** a `RedisError` with `code: 'CLOSED'` and an empty `key`. A closed
`createRawSubscriber` has dropped its connection and its channels for good.
**Fix:** create a new subscriber, or keep one for the process's lifetime and
close its `Subscription`s, not the subscriber.

```ts
const subscriber = createRawSubscriber(redis.client, { onError: log });
```

### Messages stop after a Redis restart

**When:** a hand-made subscriber connection, or a `subscribe()` /
`redis.channels.<key>.subscribe` from before 0.23.0, is listening when Redis
restarts or the network drops.
**Why:** Bun reconnects but does not restore SUBSCRIBEs, so nothing arrives
again and nothing is reported. `subscribe`, `channels.<key>.subscribe` and
`createRawSubscriber` now share a subscriber that subscribes again on every
reconnect, and opens a new connection by itself when Bun gives up or Redis was
down at the first subscribe. Messages published while it was down are lost (at
most once).
**Fix:** update `@softistx/redis`; with your own subscriber connection, use
`createRawSubscriber`.

### ``The lock "jobs:nightly" is held by somebody else, and this call did not wait for it — pass `wait` ``

**When:** `withLock` with no `wait` (the default), while another holder has
the lock.
**Why:** a `RedisError` with `code: 'LOCK_HELD'`. **Nothing ran** — this is
not a failure of the work.
**Fix:**

```ts
try {
	await withLock(client, 'jobs:nightly', work);
} catch (error) {
	if (error instanceof RedisError && error.code === 'LOCK_HELD') return; // someone else has it
	throw error;
}
```

A scheduled job that catches it and moves on is usually right; one that must
run takes `wait`.

### `The lock "jobs:nightly" is held by somebody else, and 5000ms was not long enough to wait for it`

**When:** `withLock` with `wait`, when the lock was still held when the wait
ran out.
**Why:** the same `LOCK_HELD`, after retrying every `retryDelay` until the
deadline. Nothing ran.
**Fix:**

```ts
await withLock(client, 'jobs:nightly', work, { ttl: 60_000, wait: 30_000 });
```

### `The lock "jobs:nightly" expired before its work finished: it ran longer than the 30000ms ttl, so it may have run beside another holder`

**When:** `withLock`, **after** the work returned: the release found the lock
was no longer this call's.
**Why:** the `ttl` is a deadline for the work, not a hint. Whatever is still
running past it is no longer protected, so the work may have run beside
another holder's and its result is not safe to trust. `code: 'LOCK_LOST'`.
**Fix:**

```ts
await withLock(client, 'jobs:nightly', work, { ttl: 300_000 }); // above the slowest run
```

A release that fails for another reason — a connection blip — replaces the
work's result with that error too, and the lock then stays until its `ttl`.

### `This value does not match the schema "user" stores:`

**When:** `set`, or `remember` when the loader returns the value — after the
expensive work has already been paid for. The schema's issues follow the
colon.
**Why:** a `RedisError` with `code: 'INVALID'`. A value being **written**
that does not match is a bug, not a leftover, so it throws.
**Fix:** check at the source, and hand the cache the value as it came —
the input — since the cache parses it again on the way in:

```ts
import type { z } from 'zod';

const user = await users.remember(id, async () => {
	const raw = await loadUser(id);
	const checked = userSchema.safeParse(raw);
	if (!checked.success) throw checked.error; // names the source, not the cache
	return raw as z.input<typeof userSchema>;  // valid input: the check passed
});
```

The cast is only needed where `loadUser` returns `unknown`; a typed source
returns `raw` as it is.

Returning `userSchema.parse(raw)` instead compiles only where no transform
changes a type, and even then runs the schema's transforms twice — once in the
loader, once in the cache.

A stored value that no longer matches — an older deploy's shape — is the
opposite case: it is treated as a **miss**, deleted, and read as `undefined`.

### `This message does not match the schema "orders" carries:`

**When:** `publish`, before anything is sent.
**Why:** the payload is checked against the channel's schema on the way out,
as a cache's value is. `code: 'INVALID'`.
**Fix:**

```ts
await publish(client, orders, { id, total: 12.5 }); // exactly what the schema declares
```

### `A message on "orders" does not match its schema:`

**When:** in a subscriber, on a message that was published by something else
— an older deploy, or another service writing to the same channel.
**Why:** each message is parsed before the handler sees it. The error does
**not** reach your caller: a listener's throw has nowhere to go, and Bun ends
the process on an unhandled rejection, so it goes to `onError` instead.
**Fix:**

```ts
const subscription = await subscribe(client, orders, handler, {
	onError: (error, raw) => log.warn({ error, raw }, 'unreadable message'),
});
```

Without `onError` it is written to `console.error`. The shared subscriber connection's own errors go to `onConnectionError`. An `onError` that throws
is caught and reported to `console.error`.

### A published message never arrives

**When:** `publish` resolves with `0`, or with a number smaller than the
subscriber count you expected. There is no error.
**Why:** Redis pub/sub is fire-and-forget. The number is how many subscribers
Redis handed the message to, not a delivery guarantee (two subscriptions to one channel on one client
share one connection, so they count once): a subscriber that is
not connected at that instant never sees it, and nothing is replayed.
**Fix:**

```ts
const delivered = await publish(client, orders, payload);
if (delivered === 0) await queue.add(payload); // a stream or a queue, where it must not be lost
```

### ``channel "room.changed": stream() needs a `key` in its defineChannel``

**When:** `redis.channels.roomChanged.stream('r1')` throws a `TypeError`.
**Why:** a stream filters the channel's messages by key, and the definition
has no `key` selector to give them one.
**Fix:**

```ts
export const roomChanged = defineChannel({
	name: 'room.changed',
	schema: z.object({ roomId: z.string() }),
	key: (change) => change.roomId,
});
```

### `stream: bufferSize is 0; it is a number of messages, a whole number of at least 1`

**When:** `stream(key, { bufferSize })` throws a `TypeError`; the message
names the value you passed.
**Why:** `bufferSize` is how many unread messages an iterator keeps, so it is
a whole number of at least 1 (default 256).
**Fix:**

```ts
redis.channels.roomChanged.stream('r1', { bufferSize: 64 });
```

### A keyed stream hears nothing from another process while Redis is down

**When:** with `fallback: 'local'`, `publish` resolves with `0` and only this
process's iterators receive the message.
**Why:** the fallback is local by design. If Redis had applied the publish and
only the reply was lost, the same message also arrives through the
subscription, so a local iterator can see it twice.
**Fix:** treat a keyed message as idempotent (carry a version or an id), or
leave `fallback` off and let `publish` throw.

### A keyed stream misses a message published right after it was opened

**When:** `publish` follows `stream(key)` and its first `next()` at once, and the
iterator never receives the message (`publish` may resolve with `0`).
**Why:** the first read starts the SUBSCRIBE in the background without waiting
for it, and Redis pub/sub stores nothing: a message published before the
subscription is active reaches nobody.
**Fix:** wait for the subscription before publishing:

```ts
const changes = redis.channels.roomChanged.stream('r1');
await changes.ready(); // rejects if the subscribe fails
await redis.channels.roomChanged.publish({ roomId: 'r1', text: 'hi' });
```

### `publish` throws while Redis is down, though `fallback: 'local'` is on

**When:** Redis is unreachable and no `stream()` of this process reads the
message's key (or none is open at all): `publish` rethrows the transport error,
on every call.
**Why:** the fallback only delivers to local readers; with none, it cannot tell
a message nobody wants from a message that must not be lost, so it throws.
**Fix:** for fire-and-forget events, say nobody-reading is fine:

```ts
export const runEvent = defineChannel({
	name: 'run.event',
	schema: z.object({ runId: z.string(), step: z.number() }),
	key: (event) => event.runId,
	fallback: 'local',
	onNoLocalReader: 'drop', // resolves with 0 instead of throwing
});
```

## Queues

A queue throws a `QueueError` and a bare `TypeError`. `QueueError` has a `code`
of `INVALID`, `NOT_FOUND`, `ACTIVE`, `CANCELED`, `FAILED`, `WAIT_TIMEOUT`, `TIMEOUT`, `ENQUEUE_TIMEOUT`, `LEASE_LOST`, `CLOSED` or `GROUPS_MISMATCH`, the `queue` it happened on and the `job`
id when the call was about one — never the payload. Everything the code got
wrong (a definition, an option, a page) is a `TypeError`, thrown before
anything is written. A **handler's** error — a `JobError`, or anything it
throws — is not thrown to the caller: it is kept on the job, which you read with
`get` or `list`. See the [guide](guide/queues.md).

### `add on "mails": Redis did not answer within 10000ms; the script was sent and may still run, so the job may have been added`

**When:** `add` or `addMany` (then `… so jobs may have been added`) passed its `enqueueTimeoutMs`; `code` is `ENQUEUE_TIMEOUT`.
**Why:** the connection is open but Redis, or something in between, does not reply. The command cannot be withdrawn.
**Fix:** check the server and the network, and retry with the same job `id` so the job is not added twice:

```ts
await mails.add(data, { id: `receipt:${orderId}`, enqueueTimeoutMs: 5_000 });
```

### `bindQueue on "mails": enqueueTimeoutMs is a whole number of milliseconds, 1 or more`

**When:** at `bindQueue`, `add` or `addMany` (the message names the call), with `0`, a fraction or a non-number. A `TypeError`; nothing is sent.
**Fix:**

```ts
bindQueue(client, mailQueue, { enqueueTimeoutMs: 2_000 });
```

### `defineQueue: a queue needs a name, for its keys`

**When:** at `defineQueue` (or `bindQueue: …`, for a definition written by hand), with an empty or missing `name`.
**Why:** the name is in every key the queue writes (`queue:{<name>}:…`).
**Fix:**

```ts
export const mails = defineQueue({ name: 'mails', schema });
```

### `defineQueue: "my{queue}" has braces; the name is the keys' hash tag, so it cannot hold any`

**When:** at `defineQueue`, with a `{` or `}` in `name`.
**Why:** the name is the hash tag of every key, so all of one queue's keys land on the same Redis Cluster slot; a brace of your own would end the tag early.
**Fix:**

```ts
defineQueue({ name: 'my-queue', schema });
```

### `defineQueue: "a:b" has a colon; job.key joins the queue name, job id and step name with colons, so the name cannot hold one`

**When:** at `defineQueue`, with a `:` in `name`.
**Why:** `job.key(name)` is `<queue>:<job id>:<step name>`; a colon in the queue name would make two different jobs share a key.
**Fix:**

```ts
defineQueue({ name: 'a-b', schema });
```

### `defineQueue: "mails" has no schema; a payload is checked against one both ways`

**When:** at `defineQueue`, with no `schema`, or one that is not a zod schema.
**Why:** a payload is checked on `add`, and again before a handler sees it.
**Fix:**

```ts
defineQueue({ name: 'mails', schema: z.object({ to: z.string() }) });
```

### `defineQueue: "mails" has attempts of 0; it is a whole number of runs, and must be at least 1`

**When:** at `defineQueue`, with `attempts` below 1 or not a whole number.
**Why:** `attempts` counts runs, the first included: 1 means no retry.
**Fix:**

```ts
defineQueue({ name: 'mails', schema, attempts: 1 }); // run once, never retry
```

### `defineQueue: "mails" has a backoff base of 5000ms above its max of 1000ms`

**When:** at `defineQueue`, with `backoff.base` above `backoff.max` (the max defaults to 1 hour).
**Why:** the wait doubles from `base` up to `max`; a base above the cap has no meaning.
**Fix:**

```ts
defineQueue({ name: 'mails', schema, backoff: { base: '5s', max: '5m' } });
```

### `defineQueue: "mails" has a lease of 10ms; it is renewed every third of itself, so it must be at least 30ms`

**When:** at `defineQueue`, with a `lease` under 30 ms.
**Why:** a running worker renews the lease every third of it, and a timer needs a few milliseconds to do that.
**Fix:** give it the longest a handler can run without the process dying — the default is 30 seconds.

```ts
defineQueue({ name: 'mails', schema, lease: '1m' });
```

### `defineQueue: "mails" has a keepCompleted count of -1; it is a whole number of jobs, from 0`

**When:** at `defineQueue`, with a `keepCompleted.count` that is negative or fractional.
**Why:** it is how many completed jobs stay readable.
**Fix:** use `keepCompleted: false` to keep none, or a count from 0.

```ts
defineQueue({ name: 'mails', schema, keepCompleted: { count: 100 } });
```

### `defineQueue: "mails" lease is "10 minutes"; a duration is a whole number of milliseconds or a string such as '10m'`

**When:** at `defineQueue`, with a span the queue cannot read. The option named in the message is the one that is wrong: `lease`, `backoff base`, `backoff max`, `keepFailed`, `keepCompleted age`, `timeout` or `rateLimit per`. The same words, as `add on "mails": delay is …`, come from `add` and `addMany`, and `retryIn is …` from `new JobError`. `defineQueue` and `new JobError` print the value (`is "10 minutes"`), because it is the code's own; `add` does not quote it, because a request may have chosen it.
**Why:** a duration is a whole number of milliseconds (not negative), or a number and a unit — `ms`, `s`, `m`, `h`, `d`. `'10 minutes'`, `'1w'`, `-5` and `0.5` are refused.
**Fix:**

```ts
defineQueue({ name: 'mails', schema, lease: '10m' });
```

### `defineQueue: "mails" rateLimit has a limit of 0; it is a whole number of requests, and must be at least 1`

**When:** `defineQueue` with a `rateLimit` whose `limit`, `per` or `burst` is zero, negative, fractional or not a number. The same sentence comes with `a per of …` (milliseconds) or `a burst of …` (requests).
**Why:** the queue's `rateLimit` follows the numeric rules of `defineRateLimit`, so each value must be a whole number of at least 1. The message names the value that failed.
**Fix:**

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	rateLimit: { limit: 10, per: '1s', burst: 20 }, // burst defaults to limit
});
```

### `defineQueue: "mails" rateLimit has a per of 0; it is a whole number of milliseconds, and must be at least 1`

**When:** `defineQueue` with a `rateLimit.per` of `0` (or `'0s'`). A `per` such as `-1`, `1.5` or `'10min'` is refused earlier, as `defineQueue: "mails" rateLimit per is …; a duration is a whole number of milliseconds or a string such as '10m'`.
**Why:** `per` is the window the `limit` is spent over; it must be at least one millisecond.
**Fix:**

```ts
rateLimit: { limit: 10, per: '1s' }
```

### `defineQueue: "mails" rateLimit has a burst of 0; it is a whole number of requests, and must be at least 1`

**When:** `defineQueue` with a `rateLimit.burst` of `0`, negative or fractional.
**Why:** `burst` is the bucket's size, how many claims can go at once; leave it out and it equals `limit`.
**Fix:**

```ts
rateLimit: { limit: 10, per: '1s', burst: 10 }
```

### `defineQueue: "mails" rateLimit has a burst of 100 and a per of 9007199254741ms; burst × per must be at most 9007199254740 for the script to count exactly`

**When:** `defineQueue` with a `burst` (or `limit`) times `per`, in milliseconds, above `Number.MAX_SAFE_INTEGER / 1000`.
**Why:** the Redis script counts in integers and stays exact only under that product. A `per` of years is the usual cause.
**Fix:**

```ts
rateLimit: { limit: 100, per: '1h' } // not '100y'
```

### `defineQueue: "mails" rateLimit would take longer than ten years to refill from empty (burst × per ÷ limit); check that per is in milliseconds`

**When:** `defineQueue` with a `rateLimit` whose bucket takes more than ten years to refill.
**Why:** it is almost always a `per` written in a unit smaller than milliseconds: `per: 4e11` (400 billion ms, about 12 years) with `limit: 1` throws, while a minute is `per: 60_000`. A bare `per: 60` does not throw: it is 60 milliseconds.
**Fix:**

```ts
rateLimit: { limit: 5, per: '1m' } // a string says the unit
```

### `defineQueue: "mails" has a rateLimit that is not an object; it is { limit, per, burst? }`

**When:** `defineQueue` with a `rateLimit` of a number, a string or `null`.
**Why:** a rate limit is three values, not one.
**Fix:**

```ts
rateLimit: { limit: 10, per: '1s' }
```

### `defineQueue: "mails" has groups that is not an object; it is { concurrency? }`

**When:** `defineQueue` with `groups` set to `true`, a number or a string.
**Why:** `groups` turns on per-group ordering and is an object, even an empty one.
**Fix:**

```ts
groups: {} // groups with no cap
```

### `defineQueue: "mails" has groups concurrency; it is a whole number of jobs per group, at least 1, or left out for no cap`

**When:** `defineQueue` with `groups: { concurrency }` of 0, a negative, a fraction or a non-number.
**Why:** `concurrency` is how many jobs of one group run at once; 0 is not "no cap", which is the absence of the option.
**Fix:**

```ts
groups: { concurrency: 1 } // one job at a time per group
// or
groups: {} // no cap
```

### `add on "mails": group needs groups in defineQueue`

**When:** `add` or `addMany` (the message starts `addMany on` there) with a `group`, on a queue defined without `groups`.
**Why:** an ungrouped queue keeps no per-group state, so a group would be silently ignored; the call is refused before anything is written.
**Fix:**

```ts
const mails = defineQueue({ name: 'mails', schema, groups: { concurrency: 1 } });
await mails.add(payload, { group: 'tenant-1' });
```

### `add on "mails": group is a string of 1 to 256 characters without braces or colons`

**When:** `add` or `addMany` with a `group` that is empty, longer than 256 characters, not a string, or holds a brace or a colon. The message never prints the value.
**Why:** the group is part of the keys that track it, which are joined with colons and live under the queue's `{mails}` hash tag.
**Fix:** build the group from an id, not from free text.

```ts
await mails.add(payload, { group: `tenant-${tenantId}` }); // 'tenant-1', not 'tenant:1'
```

### `add on "mails": the queue was started with no groups and this process has groups { concurrency: 2 }; every process must share groups (drain the queue and delete queue:{mails}:groups:mode to change it)`

**When:** a `QueueError` of code `GROUPS_MISMATCH`, from a call on a queue that already holds jobs: during a rolling deploy where old and new processes define `groups` differently, or when one process (a script, a test) defines the queue with another config. The call is `add` here, and `addMany`, `retry`, `remove`, `cancel`, `claim`, `complete`, `fail` or `fire` on the other paths.
**Why:** the first call writes the queue's mode to the key `queue:{mails}:groups:mode` (`0` ungrouped, `1:<concurrency>` grouped, `1:0` for `groups: {}`), and every later call checks its own mode against it before writing anything. The wordings are the two modes in `the queue was started with X and this process has Y`, each of `no groups`, `groups {}` or `groups { concurrency: N }`.
**Fix:** share the same `groups` in every process, through one exported definition.

```ts
// queues.ts, imported by the API and the worker alike
export const mails = defineQueue({ name: 'mails', schema, groups: { concurrency: 2 } });
```

To change the mode on purpose, stop every process, drain the queue, then delete the marker; the next call writes the new one.

```sh
redis-cli DEL 'queue:{mails}:groups:mode'
```

### `add on "mails": the queue was started with groups { concurrency: 2 } and this process has groups { concurrency: 3 }; every process must share groups (drain the queue and delete queue:{mails}:groups:mode to change it)`

**When:** the same `GROUPS_MISMATCH` as above, when both sides are grouped but the `concurrency` differs; `groups {}` is a third value, not the same as any number.
**Why:** the cap is part of the marker, so two processes with `concurrency: 2` and `3` would disagree on how many jobs of a group may run, and one could run a job twice or leak a slot.
**Fix:** one `concurrency` in every process; to change it, drain the queue and delete the marker as above.

```ts
groups: { concurrency: 2 } // the same literal everywhere
```

### Every ungrouped queue gains a `queue:{mails}:groups:mode` key

**When:** after upgrading to a version with groups, on a queue that never used them: its first `add`, `claim` or other write sets `queue:{mails}:groups:mode` to `0`. No error.
**Why:** the marker is written for ungrouped queues too, so that a process that later adds `groups` is refused instead of stranding jobs.
**Fix:** nothing to do. Do not delete the key while the queue runs. To turn `groups` on later, drain the queue and delete the marker first, as in the entry above, then deploy `groups` to every process at once.

### `add on "mails": id is a string of 1 to 256 characters without braces, which are a hash tag`

**When:** `add` or `addMany` (the message starts `addMany on` there) with an `id` that is empty, longer than 256, not a string, or holds a brace.
**Why:** the id is part of the job's key, whose `{<queue>}` hash tag must stay the only one.
**Fix:** leave the id out for a generated one, or build it from what identifies the job.

```ts
await queue.add(payload, { id: `receipt:${orderId}` });
```

### `add on "mails": priority is a whole number from 0 to 1000`

**When:** `add` or `addMany` with a `priority` outside 0 to 1000, or not a whole number.
**Why:** the priority is part of the job's score in the queue.
**Fix:** a lower number runs first.

```ts
await queue.add(payload, { priority: 10 });
```

### `add on "mails": delay and at say the same thing; give one`

**When:** `add` or `addMany` with both `delay` and `at`.
**Why:** both set when the job becomes due.
**Fix:**

```ts
await queue.add(payload, { delay: '10m' });
// or
await queue.add(payload, { at: new Date('2027-01-01T09:00:00Z') });
```

### `add on "mails": delay is a whole number of milliseconds or a string such as '10m'`

**When:** `add` or `addMany` with a `delay` that is negative, fractional, or a string without a known unit (`'10min'`).
**Why:** a delay is a whole number of milliseconds or a string with `ms`, `s`, `m`, `h` or `d`. The message never prints the value you passed.
**Fix:**

```ts
await queue.add(payload, { delay: '10m' });
```

### `add on "mails": at is a valid Date`

**When:** `add` or `addMany` with an `at` that is not a `Date`, or is `Invalid Date`.
**Why:** a timestamp number or an ISO string is not read; `at` is a `Date`.
**Fix:**

```ts
await queue.add(payload, { at: new Date(isoString) });
```

If `new Date(isoString)` is `Invalid Date`, gate the string first.

### `add on "mails": timeout is at least 1 millisecond, as a whole number or a string such as '10m'`

**When:** `add` or `addMany` with a `timeout` that is `0`, negative, fractional, or a string without a known unit (`'10min'`).
**Why:** a job's own `timeout` replaces the queue's for that job, and a run cannot be limited to less than a millisecond. The message never prints the value you passed.
**Fix:**

```ts
await queue.add(payload, { timeout: '30s' });
```

### `add on "mails": debounce and throttle cannot be combined; give one`

**When:** `add` or `addMany` with both `debounce` and `throttle`.
**Why:** each names the job's key in its own way; a job is one or the other.
**Fix:**

```ts
await queue.add(payload, { throttle: { key: 'digest:42', window: '1m' } });
```

### `add on "mails": debounce and id cannot be combined; the key names the job`

**When:** `add` or `addMany` with `debounce` (or `throttle`) and an `id`. The message starts `throttle and id` for a throttle.
**Why:** the `key` of the debounce or throttle is the job's name; an `id` would name it twice.
**Fix:**

```ts
await queue.add(payload, { debounce: { key: `receipt:${orderId}`, wait: '5s' } });
```

### `add on "mails": debounce and delay cannot be combined; wait sets the run time`

**When:** `add` or `addMany` with `debounce` and `delay` or `at` (the message says `debounce and at` for the second). A throttle may carry a `delay` or `at`.
**Why:** a debounce runs the job once `wait` has passed since the last add; a `delay` would set the run time a second time.
**Fix:**

```ts
await queue.add(payload, { debounce: { key: 'digest:42', wait: '5s' } });
```

### `add on "mails": debounce is an object { key, wait }`

**When:** `add` or `addMany` with a `debounce` that is not an object, such as `true` or `'5s'`. A throttle says `throttle is an object { key, window }`.
**Why:** it needs a key to name the job and a span.
**Fix:**

```ts
await queue.add(payload, { debounce: { key: 'digest:42', wait: '5s' } });
await queue.add(payload, { throttle: { key: 'digest:42', window: '1m' } });
```

### `add on "mails": debounce.key is a string of 1 to 256 characters without braces, which are a hash tag`

**When:** `add` or `addMany` with a `debounce.key` (or `throttle.key`) that is empty, longer than 256 characters, has braces, or is not a string.
**Why:** the key becomes part of a Redis key, and braces would change its hash tag.
**Fix:**

```ts
await queue.add(payload, { throttle: { key: `digest:${userId}`, window: '1m' } });
```

### `add on "mails": debounce.wait is at least 1 millisecond, as a whole number or a string such as '10m'`

**When:** `add` or `addMany` with a `debounce.wait` (or `throttle.window`, named `throttle.window` in the message) that is missing, `0`, negative, fractional or a string without a known unit.
**Why:** the span is a duration of at least one millisecond. The message never prints the value.
**Fix:**

```ts
await queue.add(payload, { debounce: { key: 'digest:42', wait: '5s' } });
```

### `work on "mails": concurrency is a whole number from 1 to 1000`

**When:** `queue.work(handler, { concurrency })`, with a value outside 1 to 1000 or not a whole number.
**Why:** that many jobs run at once in this worker.
**Fix:** run more workers rather than a huge concurrency.

```ts
queue.work(handler, { concurrency: 8 });
```

### `list on "mails": offset is a whole number from 0`

**When:** `queue.list(state, { offset })`. `queue.schedules.list({ offset })` reads `schedules.list on "mails": offset is a whole number from 0`.
**Why:** a page starts at its offset into the state's order.
**Fix:**

```ts
await queue.list('failed', { offset: 50, limit: 50 });
```

### `list on "mails": limit is a whole number from 1 to 1000`

**When:** `queue.list(state, { limit })`, with a limit outside 1 to 1000. `queue.schedules.list({ limit })` reads `schedules.list on "mails": limit is a whole number from 1 to 1000`.
**Why:** a page reads each of its jobs; a bound keeps one call small.
**Fix:** page through with `offset`.

```ts
await queue.list('completed', { limit: 1000 });
```

### `list on "mails": state is one of waiting, delayed, active, completed, failed`

**When:** `queue.list(state)` with a state this queue does not have (the TypeScript types refuse it too).
**Why:** the states are `waiting`, `delayed`, `active`, `completed` and `failed`.
**Fix:**

```ts
await queue.list('completed');
```

### `add on "mails": the data does not match the schema (invalid_type)`

**When:** `add` (or `addMany on "mails": …`, naming the call). A `QueueError`, `code: 'INVALID'`, `queue: 'mails'`; **nothing was written**, and for `addMany` nothing of the batch was. A payload that parses but does not survive JSON (a `z.date()`, a `Map`) says `… does not match the schema once stored as JSON (invalid_type)`, and one JSON cannot write at all (a `bigint`, `undefined` at the top) says `the data has no JSON form`. A schema whose refine or transform throws on the payload says `(a check threw)` in place of the codes, and the thrown message is dropped.
**Why:** the payload is refused by the queue's schema. The message carries the zod issue **codes** only, each once, never the data, the paths or zod's messages: a `z.strictObject` quotes the stray key it found and a `z.record` puts its keys in the path, and both came from a request. The error has no `cause` for the same reason.
**Fix:** validate the body where it comes in, with the same schema, and answer with what that says; `queue.definition.schema.safeParse(body)` gives the issues.

```ts
try {
	await queue.add(body);
} catch (error) {
	if (error instanceof QueueError && error.code === 'INVALID') {
		console.error(error.message); // the call, the queue and the issue codes
		return new Response('Bad payload', { status: 400 });
	}
	throw error;
}
```

### `retry on "mails": job "receipt:42" is not failed`

**When:** `queue.retry(id)`. A `QueueError`, `code: 'NOT_FOUND'`, with `job` set.
**Why:** `retry` puts a **failed** job back; there is no such job in `failed` — it may not exist, still be running or waiting, have completed, or have been trimmed by `keepFailed`.
**Fix:** look at it first.

```ts
const job = await queue.get('receipt:42');
if (job?.state === 'failed') await queue.retry(job.id);
```

### `retry on "mails": fresh is true or false`

**When:** `queue.retry(id, { fresh })` with a `fresh` that is neither `true` nor `false` (a string, a number, `null`). A `TypeError`, thrown before any call to Redis, so the job is untouched.
**Why:** `fresh` picks between resuming after the last finished step and running every step again, so a truthy value such as `'true'` or `1` is refused rather than guessed.
**Fix:**

```ts
await queue.retry('receipt:42', { fresh: true });
```

### `remove on "mails": no job "receipt:42"`

**When:** `queue.remove(id)`. A `QueueError`, `code: 'NOT_FOUND'`.
**Why:** the job does not exist — never added, already removed, or trimmed by `keepCompleted` or `keepFailed`.
**Fix:** treat it as removed.

```ts
await queue.remove('receipt:42').catch((error) => {
	if (!(error instanceof QueueError && error.code === 'NOT_FOUND')) throw error;
});
```

### `remove on "mails": job "receipt:42" is running`

**When:** `queue.remove(id)`. A `QueueError`, `code: 'ACTIVE'`.
**Why:** a worker holds the job. Removing it would let a handler run on for a job the queue no longer knows, so it is refused.
**Fix:** wait for it to settle — or for its lease to lapse, if the worker died — then remove it.

```ts
const job = await queue.get('receipt:42');
if (job && job.state !== 'active') await queue.remove(job.id);
```

### A job's `error` is `INVALID: the stored data does not match the schema`

**When:** reading a failed job with `get` or `list`: `error` is `{ name: 'QueueError', message: 'INVALID: the stored data does not match the schema' }`, and the job's `data` is `undefined`. Its handler never ran.
**Why:** the schema changed while the job was waiting, so the stored payload no longer parses. It fails at once, without a retry, rather than reach a handler as something it is not.
**Fix:** make the schema accept the old shape (a default, or `.optional()` on the new field), then `retry` the job. Change a queue's schema in two steps — widen it, drain the queue, then narrow it.

```ts
const schema = z.object({ to: z.string(), template: z.string().default('welcome') });
await queue.retry(job.id);
```

### A job's `error` is `INVALID: a stored job this package could not have written`

**When:** reading a failed job with `get` or `list`: `error` is `{ name: 'QueueError', message: 'INVALID: a stored job this package could not have written' }`. Its handler never ran.
**Why:** a worker claimed an id whose Redis hash lacks what a job needs (`data`, a numeric `attempt`, `attempts` and `priority`), so something other than this package wrote or edited it. It is moved to `failed` once, and never run or repaired.
**Fix:** find what wrote to the queue's keys (a script, `redis-cli`, another application sharing the name), then `remove` the job and `add` it again. A job this package wrote is never refused this way.

```ts
await queue.remove(job.id);
await queue.add(payload, { id: job.id });
```

### `finished on "mails": job "receipt:42" failed`

**When:** `await job.finished()` rejects with a `QueueError` of code `FAILED` once the job has failed for good (its attempts are spent, or a `JobError` said not to retry).
**Why:** `finished` waits for the final outcome, and a failure is an outcome. `lastError` carries the `name` and `message` of the handler's last error. The message never holds the payload, so log it as it is.
**Fix:**

```ts
try {
	await job.finished();
} catch (error) {
	if (error instanceof QueueError && error.code === 'FAILED') {
		console.error(error.job, error.lastError?.name, error.lastError?.message);
	} else throw error;
}
```

### `finished on "mails": job "receipt:42" was canceled`

**When:** `finished()` rejects with code `CANCELED`, after `job.cancel()` or `queue.cancel` ran on that job, from any process.
**Why:** a canceled job has no result. `finished` hears the cancel on the events channel. A cancel deletes the job, so if that event was missed, the re-read finds nothing and `finished` rejects with `NOT_FOUND` instead (next entry).
**Fix:** catch `CANCELED` where you wait, as for `FAILED`, and treat it as an outcome, not a fault. Handle `NOT_FOUND` the same way when your own code cancels jobs.

### `finished on "mails": job "receipt:42" is not in the queue`

**When:** `finished()` rejects with code `NOT_FOUND`.
**Why:** the job is not stored: it was never added, was removed, or is gone because `keepCompleted: false` (or a count or age) trimmed it before `finished` read it. With `keepCompleted: false` this can also happen during the wait: a job that completes is deleted at once, so if its event is missed, the re-reads find nothing and the wait ends here instead of with the result. A job canceled while its event was missed also reads as absent, and ends here rather than as `CANCELED`. A job that completes or is canceled just as `finished` starts is not this case: `finished` lets an event already on its way land before it believes the first read. An absent job found by a later re-read is believed only after two re-reads in a row, to leave a completed job's event time to land.
**Fix:** wait on the handle `add` returned, before the job can be trimmed, and keep completed jobs long enough for a late reader.

```ts
const job = await queue.add(payload);
const result = await job.finished({ timeout: '30s' });
```

```ts
defineQueue({ name: 'mails', schema, keepCompleted: { count: 100 } });
```

### `finished on "mails": job "receipt:42" did not finish in time`

**When:** `finished({ timeout })` rejects with code `WAIT_TIMEOUT`.
**Why:** the job was still waiting or running when the wait's `timeout` passed. Only the wait ends: the job keeps its place and runs on.
**Fix:** wait longer, or catch it and look again later with `get`.

```ts
const job = await queue.add(payload);
await job.finished({ timeout: '2m' });
```

### `finished on "mails": job "receipt:42" has a result the result schema refuses`

**When:** `finished()` rejects with code `INVALID`, for a job that completed.
**Why:** the stored result no longer passes the queue's `result` schema as it is **now**: the schema changed after the job completed (a field made required, a type narrowed), or a refine or transform in it throws on that value. The worker checked the result against the schema it had when it stored it, so this is a reader's schema disagreeing with a writer's. The message names the queue and the job, never the result.
**Fix:** keep the result schema readable for what is already stored — add fields as optional, or with a `.default()` — and catch `INVALID` where a stored result may predate the change. A refine or transform should return `false` or add an issue, not throw.

```ts
const resizes = defineQueue({
	name: 'resizes',
	schema: z.object({ imageId: z.string() }),
	result: z.object({ url: z.string(), bytes: z.number().optional() }), // new field: optional
});
```

### `finished on "mails": timeout is at least 1 millisecond, as a whole number or a string such as '10m'`

**When:** `finished`, `add` or `addMany` is given a `timeout` that is not a duration, or is 0. The message names the call, `finished on` or `add on`, and never prints the value.
**Why:** a duration is a whole number of milliseconds or a number and a unit (`ms`, `s`, `m`, `h`, `d`), and a timeout of 0 would end at once.
**Fix:**

```ts
await job.finished({ timeout: '10m' });
```

### `defineQueue: "mails" has a timeout of 0ms; it must be at least 1ms, or left out for no limit`

**When:** at `defineQueue`, with `timeout: 0`. A `timeout` that is not a duration reads as the duration entry above, naming `timeout`.
**Why:** `timeout` is how long one attempt may run before its signal aborts; 0 would abort every run at once.
**Fix:** a span of at least one millisecond, or leave `timeout` out for no limit.

```ts
defineQueue({ name: 'mails', schema, timeout: '30s' });
```

### `run on "mails": job "receipt:42" ran past its timeout`

**When:** this is the `signal.reason` (a `QueueError` of code `TIMEOUT`) that a handler's `signal` carries once an attempt ran longer than the job's `timeout`, or the queue's.
**Why:** the worker aborts the signal, frees the slot, and fails the attempt with the stored error `TIMEOUT: the attempt ran past its timeout` (next entry), so it can retry.
**Fix:** pass the signal to whatever the handler waits on, so the work stops with the abort, and raise `timeout` if the work is slow rather than stuck.

```ts
queue.work(async ({ data, signal }) => {
	await fetch(data.url, { signal });
});
```

### A job's `error` is `TIMEOUT: the attempt ran past its timeout`

**When:** reading a failed or retrying job with `get` or `list`, or in a `failed` or `retrying` event: `error` is `{ name: 'TIMEOUT', message: 'the attempt ran past its timeout' }`.
**Why:** the attempt ran past its `timeout`. It is retried with the queue's backoff while attempts remain, unlike an `INVALID` failure.
**Fix:** as for the entry above. A timed-out job that `finished` waits on ends as `FAILED` with this `lastError` once its attempts are spent.

### `run on "mails": job "receipt:42" lost its lease`

**When:** a worker's `error` event carries a `QueueError` of code `LEASE_LOST`, and the handler's `signal` aborts with it.
**Why:** another worker took the job: the lease was not renewed in time (a stalled process, a lost Redis connection), or a `cancel` was published before this worker's subscription was live, so the renewal found the job gone and reported it as lost rather than canceled. The run is abandoned and its late return is dropped.
**Fix:** listen for `error`, and give `lease` more than the longest pause the process can take.

```ts
const worker = queue.work(handler);
worker.on('error', (error) => {
	if (error instanceof QueueError && error.code === 'LEASE_LOST') {
		console.warn(error.queue, error.job);
	}
});
```

### `step on "mails": name is a string of 1 to 128 characters without ":"`

**When:** `job.step(name, fn)` in a handler, before anything runs. `job.key(name)` says the same as `key on "mails": name is …`. A `TypeError`, not a `QueueError`.
**Why:** the name is part of the Redis field the step is stored under, so it must be a string of 1 to 128 characters, and `:` is the separator. An empty name, a number or a name built from a value that turned out empty is refused, and no round trip is made.
**Fix:** a fixed name, or one built from an id with no colon.

```ts
await job.step(`send-${item.id.replaceAll(':', '-')}`, () => send(item));
```

### `step on "mails": step "send" already ran in this attempt`

**When:** `job.step('send', …)` a second time in one run of the handler. A `TypeError`, thrown before any round trip. Two cases: a loop that reuses one name, and a retry written inside the handler around a step whose `fn` threw (the name is spent once the step begins).
**Why:** a step is stored once per job under its name, so a name used twice in an attempt would hand back the first value for the second call. The names are kept per attempt: the next attempt may use them again, and replays what was stored.
**Fix:** one name per call, and retry by throwing, so the queue runs the next attempt, which skips the steps that finished.

```ts
for (const item of items) {
	await job.step(`send-${item.id}`, () => send(item));
}
// no try/catch around a step to call it again: let it throw, the queue retries the job
```

### A job's `error` is `INVALID: step on "mails": step "send" returned a value …`

**When:** `fn` of a step returned. The job fails at once, without retry, and its `error` is `{ name: 'QueueError', message: 'INVALID: step on "mails": step "send" returned a value that has no JSON form' }`. With a `schema`, the end of the message is `does not match the schema (invalid_type)`, or `does not match the schema once stored as JSON (invalid_type)`. Nothing was stored for the step.
**Why:** `fn` already ran, so its side effect happened; only its value cannot be stored. The value is stored as JSON, and read back the same way on a retry, so it must survive the round trip: a `Date`, a `Map`, a `bigint`, `NaN` or `{ a: undefined }` has no JSON form. With a `schema` the stored text is its output, and it must accept that text too. Retrying would return the same value.
**Fix:** return plain JSON, or a `schema` that turns the value into it. Make `fn` safe to repeat with `job.key` before you `retry` the job, since `fn` runs again. Once `fn` is fixed, `retry(id, { fresh: true })` clears the stored step values and runs every step again; `job.key` is unchanged, so a repeat is still recognised downstream.

```ts
await job.step('send', async () => {
	const sent = await send(item);
	return { id: sent.id, at: sent.at.toISOString() }; // not the Date
});
```

### A job's `error` is `INVALID: step on "mails": step "send" holds a value the schema refuses`

**When:** a step whose value was stored by an earlier attempt, read back with a `schema`. The job fails without retry. The same message appears on the attempt that ran `fn`, if the stored text does not parse through the schema again.
**Why:** the schema now refuses what was stored: it changed between two deploys while the job was waiting or retrying, or the step's name was kept for a different value. Retrying would read the same value.
**Fix:** change a step's schema only in a way that still accepts the stored values (add `.optional()` to a new field), or give the step a new name when its value changes shape. Then `retry` the job: the new name runs `fn` again. Or, with the schema fixed, `retry(id, { fresh: true })` clears the stored step values and runs every step again; `job.key` is unchanged.

```ts
await job.step('send-v2', () => send(item), { schema: ReceiptV2 });
```

### `run on "mails": job "receipt:42" lost its lease` from `job.step`

**When:** `job.step(...)` rejects with a `QueueError`, `code: 'LEASE_LOST'`, and `fn` did not run. The worker's `error` event carries it too, as in the entry above.
**Why:** the step is fenced by the job's token and lease: the lease lapsed before the step began or committed (a long synchronous block, an event-loop stall, a `lease` shorter than the pauses of the process), or another worker took the job over. The queue refuses the step so a stale attempt never runs it nor writes its value. Whatever the other attempt does is not undone by this one.
**Fix:** give `lease` more than the longest pause, keep synchronous blocks short or yield between slices, and cut a long job into smaller steps so each one commits on its own.

```ts
const queue = defineQueue({ name: 'mails', schema, lease: '2m' });

await job.step('render', () => render(batch));
await new Promise((resolve) => setImmediate(resolve)); // let the lease renew
await job.step('send', () => send(batch));
```

It is safe to let the error go: the attempt is abandoned, the job is taken back, and the next attempt replays the steps that committed and runs `fn` of the one that did not, so a committed value is never overwritten by a stale attempt. The fence is checked at the step's edges, not while `fn` runs, so `fn` may run more than once (a crash, or a lease lapsing mid-`fn`): make it safe to repeat, and pass `job.key(name)` downstream.

### `run on "mails": job "receipt:42" was aborted because the worker closed`

**When:** the handler's `signal` aborts with a `QueueError` of code `CLOSED`, after `worker.close()` waited its `grace` and a job was still running.
**Why:** `close` waits up to `grace` (30 seconds by default) for running jobs, then aborts what remains. Nothing is emitted, the lease lapses, and another worker runs the job again.
**Fix:** give `close` a `grace` longer than the slowest handler, and let handlers stop on `signal`.

```ts
await worker.close({ grace: '1m' });
```

### `close on "mails": grace is a whole number of milliseconds or a string such as '10s'`

**When:** `worker.close({ grace })` with a value that is not a duration. The value is not printed.
**Why:** `grace` is a duration: a whole number of milliseconds, or a number and a unit.
**Fix:**

```ts
await worker.close({ grace: '10s' });
```

### `progress on "mails": progress is a number from 0 to 100`

**When:** a handler calls `progress(value)` with a value outside 0 to 100, `NaN`, or not a number. The returned promise rejects with a `TypeError`.
**Why:** progress is a percentage. A call after the run was aborted stores nothing and does not throw.
**Fix:**

```ts
queue.work(async ({ data, progress }) => {
	await progress(Math.min(100, Math.round(done / total * 100)));
});
```

### `defineQueue: "mails" has a result that is not a schema; a result is checked against one both ways`

**When:** at `defineQueue`, with a `result` that has no `safeParse`, such as a type or a plain object.
**Why:** a result is checked against its schema when stored and again when `finished` reads it, as a payload is.
**Fix:**

```ts
defineQueue({ name: 'mails', schema, result: z.object({ messageId: z.string() }) });
```

### A job's `error` is `INVALID: the result does not match the result schema`

**When:** reading a failed job with `get` or `list`: `error` is `{ name: 'QueueError', message: 'INVALID: the result does not match the result schema' }`. The handler ran to the end.
**Why:** what the handler returned fails the queue's `result` schema, or has no JSON form (a `Date`, a `bigint`). A handler that returns nothing fails this way when `result` is required: `undefined` is refused like any other value. The job is not retried, and the stored message keeps the zod codes out, because a result may hold data.
**Fix:** return what the schema describes, or mark it optional when a run may return nothing.

```ts
defineQueue({ name: 'mails', schema, result: z.object({ messageId: z.string() }).optional() });
```

### A handler keeps running after its job was canceled, timed out or lost

**When:** the work continues (a request, a query) although `finished` rejected or the slot took another job.
**Why:** the worker only aborts `signal`. A handler that does not watch it keeps running, and what it returns later is dropped, with no event; its side effects still happen.
**Fix:** pass `signal` to everything the handler awaits, or check it between steps.

```ts
queue.work(async ({ signal }) => {
	for (const step of steps) {
		signal.throwIfAborted();
		await step();
	}
});
```

### `finished` takes up to 5 seconds longer than the job

**When:** `finished()` resolves or rejects several seconds after the job ended, with no error.
**Why:** `finished` hears the outcome on the queue's events channel. If that message is lost (a dropped connection), it learns the outcome only on its re-read, which runs every 5 seconds.
**Fix:** none needed for correctness. Keep `keepCompleted` above zero so the re-read finds the job, and set a `timeout` that allows the 5 seconds.

### `queue script reply not recognised: <what>` and `add on "mails": the script answered nothing`

**When:** a call on a queue throws a plain `Error`, not a `QueueError`. A consumer is unlikely to meet either.
**Why:** the first means a Redis script answered in a shape this package does not read (the script and its parser drifted apart, or the queue's keys were edited by something else). The second means `add` got no handle back from its script. Neither message holds data.
**Fix:** nothing in your code changes it. Check that every process runs the same version of the package, then report it, with the message, as an issue on the package's repository.

### `WRONGTYPE Operation against a key holding the wrong kind of value` from a queue

**When:** a worker's claim, or a `COMPLETE` or `FAIL`, rejects with `WRONGTYPE` on a queue that has a `rateLimit`. A job may already be settled when the call fails, so it can be counted done and still reject.
**Why:** the queue keeps its limiter in `queue:{name}:rate`, which must be a hash. Something else wrote a string, list or set to that key.
**Fix:** never write to a key under `queue:{name}:`; delete the stray key, and the queue recreates its own.

```ts
await client.del('queue:{mails}:rate'); // the name you gave defineQueue, in braces
```

### My worker does nothing

**When:** `queue.work` is running, jobs are `waiting`, and no handler is called.
**Why:** either the queue is paused, or its `rateLimit` has no token left, so claims return nothing until the bucket refills.
**Fix:** look at `counts().paused`; `resume()` lifts a pause. Otherwise wait for the refill, or raise `rateLimit.limit` and `burst`.

```ts
const { paused, waiting } = await queue.counts();
if (paused) await queue.resume();
```

### A job ran twice

**When:** a handler's side effect — a mail, a charge — happened two times for one job.
**Why:** a queue runs a job **at least once**. If a worker dies, or loses Redis for a whole `lease`, another worker takes the job and runs it again; a handler slower than its lease can overlap its own second run, and the first run's late result is refused.
**Fix:** make the handler idempotent, keyed on the job's id, which is the same on every run; and give `lease` more than the handler's slowest run.

```ts
queue.work(async ({ id, data }) => {
	await provider.send(data.to, { idempotencyKey: id });
});
```

Durable steps, which record what a handler has done, are on the [roadmap](roadmap.md).

### A job added with an `id` never runs

**When:** `add` returned `{ deduplicated: true }`, and the payload you sent is not what runs.
**Why:** an id is taken for as long as the job is stored, completed and failed jobs included, until `keepCompleted` or `keepFailed` trims it. The second `add` with that id changes nothing.
**Fix:** give each distinct job its own id, or `remove` the old one first.

```ts
const { deduplicated } = await queue.add(payload, { id: `receipt:${orderId}` });
```

### `defineQueue: "mails" schedule "nightly": cron minute: 61 is out of range 0-59`

**When:** `defineQueue`, or `schedules.upsert` (its message opens `schedules.upsert on "mails": schedule "nightly": cron …`), with a field value outside its range. The field named is `minute` (0-59), `hour` (0-23), `day of month` (1-31), `month` (1-12) or `day of week` (0-7).
**Why:** A cron field takes only the values of its range; `7` is Sunday as well as `0`.
**Fix:** Write the value inside the range:

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	schedules: { nightly: { cron: '0 3 * * *', data: { to: 'ops@example.com', template: 'report' } } },
});
```

### `defineQueue: "mails" schedule "nightly": cron minute: step 0 must be at least 1`

**When:** A cron with `*/0` or `a-b/0`.
**Why:** A step of 0 would never advance.
**Fix:** Use a step of 1 or more:

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	schedules: { nightly: { cron: '*/5 * * * *', data: { to: 'ops@example.com', template: 'report' } } },
});
```

### `defineQueue: "mails" schedule "nightly": cron hour: range 17-9 is reversed`

**When:** A cron with a range whose start is after its end.
**Why:** A range runs upward and does not wrap past the end of the field.
**Fix:** Split it in two, as a list:

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	schedules: { nightly: { cron: '0 17-23,0-9 * * *', data: { to: 'ops@example.com', template: 'report' } } },
});
```

### `defineQueue: "mails" schedule "nightly": cron month: "foo" is not a value or a name`

**When:** A cron with a word the field does not know. Months take `jan`-`dec`, days of week `sun`-`sat`; the same refusal reads `is not a value or a range` or `is not a step` for other malformed text.
**Why:** Only numbers and the month and weekday names are read, in any case.
**Fix:** Use a number or a known name:

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	schedules: { nightly: { cron: '0 3 * jan *', data: { to: 'ops@example.com', template: 'report' } } },
});
```

### `defineQueue: "mails" schedule "nightly": cron minute: "1/2/3" has more than one "/"`

**When:** A cron item with two slashes. A range with two dashes reads `cron minute: "1-2-3" is not a value or a range`.
**Why:** an item is `value`, `a-b`, `*`, with at most one `/step` after it.
**Fix:**

```ts
schedules: { nightly: { cron: '*/5 * * * *', data: { to: 'ops@example.com', template: 'report' } } },
```

### `defineQueue: "mails" schedule "nightly": cron needs five fields (minute hour day-of-month month day-of-week), got 6`

**When:** A cron with a number of fields other than five, such as a seconds field.
**Why:** A cron is minute, hour, day of month, month and day of week, with no seconds.
**Fix:** Give five fields; use `every` for an interval under a minute (at least `1s`):

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	schedules: { nightly: { cron: '*/10 * * * *', data: { to: 'ops@example.com', template: 'report' } } },
});
```

### `defineQueue: "mails" schedule "nightly": cron needs five fields (minute hour day-of-month month day-of-week), got 1`

**When:** A macro such as `@daily`, `@hourly` or `@reboot`.
**Why:** Macros are not read, so the text counts as one field.
**Fix:** Write the macro out:

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	schedules: { nightly: { cron: '0 0 * * *', data: { to: 'ops@example.com', template: 'report' } } },
});
```

### `defineQueue: "mails" schedule "nightly": cron day of month and day of week: no day of a 400-year cycle matches, so it would never match`

**When:** A cron whose date does not exist, such as `0 0 31 2 *`.
**Why:** The parser walks a full 400-year calendar and finds no day.
**Fix:** Pick a date that exists:

```ts
const mails = defineQueue({
	name: 'mails',
	schema,
	schedules: { nightly: { cron: '0 0 28 2 *', data: { to: 'ops@example.com', template: 'report' } } },
});
```

### `defineQueue: "mails" schedule "nightly": timezone "Mars/Base" is not a time zone name Intl accepts, such as "UTC" or "Europe/Paris"`

**When:** `timezone` of a cron schedule is not a zone `Intl` knows.
**Why:** The zone is checked with `Intl.DateTimeFormat`, and the runtime's zone data decides.
**Fix:** Use an IANA name; it defaults to `"UTC"`:

```ts
schedules: { nightly: { cron: '0 3 * * *', timezone: 'Europe/Paris', data: { to: 'ops@example.com', template: 'report' } } },
```

### `defineQueue: "mails" schedule "nightly" has both cron and every; give one`

**When:** A schedule with `cron` and `every` together.
**Why:** They are two ways to say when.
**Fix:** Keep one:

```ts
nightly: { every: '1h', data: { to: 'ops@example.com', template: 'report' } }
```

### `defineQueue: "mails" schedule "nightly" has neither cron nor every; give one`

**When:** A schedule with no `cron` and no `every`.
**Why:** Nothing says when it fires.
**Fix:** Give one:

```ts
nightly: { cron: '0 3 * * *', data: { to: 'ops@example.com', template: 'report' } }
```

### `defineQueue: "mails" schedule "nightly" has a timezone with every; a timezone goes with a cron`

**When:** `timezone` next to `every`.
**Why:** An interval counts elapsed time and has no wall clock.
**Fix:** Drop the timezone, or use a cron:

```ts
nightly: { every: '1h', data: { to: 'ops@example.com', template: 'report' } }
```

### `defineQueue: "mails" schedule "nightly" is not an object with cron or every, and data`

**When:** `defineQueue`, or `schedules.upsert` (its message opens `schedules.upsert on "mails": schedule "nightly" …`), with a schedule that is not an object. The same kind of refusal reads `has a cron that is not text` or `has a timezone that is not text`, and `defineQueue: "mails" schedules is an object of schedule id to schedule` when `schedules` itself is an array, `null` or not an object.
**Why:** a schedule is `{ cron, timezone?, data }` or `{ every, data }`, and `schedules` maps each id to one.
**Fix:**

```ts
schedules: { nightly: { cron: '0 3 * * *', timezone: 'Europe/Paris', data: { to: 'ops@example.com', template: 'report' } } },
```

### `defineQueue: "mails" schedule "nightly" has an every under 1 second; it is at least 1s`

**When:** `every` below 1000 ms. A value that is not a number of milliseconds or a string such as `'10m'` reads `has an every that is not a duration; …`. One above 999999999999999 ms reads `has an every above 999999999999999 ms`.
**Why:** A schedule fires at most once a second.
**Fix:** Give `1s` or more:

```ts
nightly: { every: '1s', data: { to: 'ops@example.com', template: 'report' } }
```

### `defineQueue: "mails" a schedule id is a string of 1 to 256 characters without braces or colons`

**When:** A schedule id that is empty, too long, or holds `{`, `}` or `:`. `schedules.upsert` and `schedules.remove` read `schedules.upsert on "mails": a schedule id is …`.
**Why:** The id is part of the Redis key and of the job id `schedule:<id>:<due>`, where braces and colons would split it.
**Fix:** Use a plain id:

```ts
schedules: { 'nightly-report': { cron: '0 3 * * *', data: { to: 'ops@example.com', template: 'report' } } },
```

### `defineQueue: "mails" has 1001 schedules; at most 1000, which is what one sync takes`

**When:** A definition with more than 1 000 static schedules.
**Why:** The worker writes the whole set in one script call.
**Fix:** Keep the static set under 1 000 and add the rest at run time with `schedules.upsert` (the definition set as a whole stays under 2 000):

```ts
const queue = bindQueue(redis.client, mails);
await queue.schedules.upsert(`tenant-${id}`, { every: '1h', data: { to, template: 'digest' } });
```

### `bindQueue: "mails" has schedules that are not the ones defineQueue resolves`

**When:** `bindQueue` with a definition that was not made by `defineQueue`, or one copied with a changed `schedules`. Every other refusal of `defineQueue` is checked again here and opens `bindQueue: "mails" …` instead.
**Why:** `bindQueue` trusts only what `defineQueue` resolved, so it checks the definition again.
**Fix:** bind the definition `defineQueue` returned, and change a schedule in `defineQueue`.

```ts
const queue = bindQueue(redis.client, mails);
```

### `defineQueue: "mails" schedule "nightly" data does not match the schema (invalid_type)`

**When:** A schedule whose `data` does not pass the queue's `schema`, in `defineQueue` or in `schedules.upsert`, which prints `schedules.upsert on "mails": schedule "n2" data does not match the schema (invalid_type)`. It is a `QueueError` with code `INVALID`, not a `TypeError`. Only the zod issue code in the parentheses varies; the message never quotes the data.
**Why:** Each occurrence is a job, so its payload has to pass the schema, and survive the JSON round trip, now rather than when it fires.
**Fix:** Give data that the schema accepts as its output:

```ts
nightly: { cron: '0 3 * * *', data: { to: 'ops@example.com', template: 'report' } },
```

### `schedules.upsert on "mails": "nightly" belongs to the definition; change it in defineQueue`

**When:** `schedules.upsert` or `schedules.remove` (`schedules.remove on "mails": …`) on an id that `defineQueue` declares.
**Why:** Each worker start re-syncs the definition, which would undo the change.
**Fix:** Edit it in `defineQueue`, or use another id for a runtime schedule:

```ts
const queue = bindQueue(redis.client, mails);
await queue.schedules.upsert('nightly-extra', {
	cron: '0 4 * * *',
	data: { to: 'ops@example.com', template: 'report' },
});
```

### `schedules.remove on "mails": no schedule "nightly"`

**When:** `schedules.remove` on an id the queue does not hold. It is a `QueueError` with code `NOT_FOUND`.
**Why:** the schedule was never added, or was already removed.
**Fix:** treat it as removed, or list first.

```ts
try {
	await queue.schedules.remove('nightly-extra');
} catch (error) {
	if (!(error instanceof QueueError) || error.code !== 'NOT_FOUND') throw error;
}
```

### `add on "mails": id cannot start with "schedule:", which names scheduled occurrences`

**When:** `queue.add(data, { id })` with an id starting `schedule:`.
**Why:** Occurrences of a schedule are added as `schedule:<id>:<due ms>`, and the prefix is theirs alone.
**Fix:** Use another prefix:

```ts
await redis.queues.mails.add(data, { id: `receipt:${orderId}` });
```

### My schedule does not fire

**When:** `schedules.list()` shows the schedule, but no job comes.
**Why:** Occurrences are added by a worker, not by Redis. Three causes. (1) No `queue.work` is running, so nothing fires, and a missed occurrence is added once when a worker returns. (2) The queue is paused: the worker still fires, but only at its 5 s cadence, so a schedule can be late by that much. (3) The spec no longer parses (a stored cron or zone the running version refuses): the worker defers it an hour and emits an `error` event `schedule "nightly" of "mails" no longer parses; deferred for an hour`, never quoting the spec.
**Fix:** Read `next` in `schedules.list()` (soonest first). A `next` in the past means no worker is firing; one an hour ahead of where it should be means the deferral. Then check the worker and listen for `error`:

```ts
const queue = redis.queues.mails;
for (const s of await queue.schedules.list()) console.log(s.id, s.next, s.origin);
const { paused } = await queue.counts();
if (paused) await queue.resume();
const worker = queue.work(handler);
worker.on('error', (error) => console.error(error));
```

### `ERR the definition set holds more than 2000 ids`

**When:** A worker starts (the sync of the definition) and the `error` event carries this reply, again on each retry, or `ERR at most 1000 schedules per call`.
**Why:** SYNC keeps the ids the definition owns in the set `schedules:definition` and refuses to sweep more than 2 000. A definition can never exceed 1 000 schedules, so the set was polluted by writes that are not SYNC's. Nothing is written. Jobs keep running meanwhile. Only the static schedules are not updated until a SYNC succeeds, which the worker retries every 1 to 30 s. Until then, a schedule removed from the definition still fires.
**Fix:** Remove from the set only the ids that have no definition-owned schedule behind them, then let the next SYNC run. Do not `DEL` the whole set. An id it still held for an older definition would then never be swept, and that schedule would keep firing, since `upsert` and `remove` refuse definition-owned ids.

```sh
key='queue:{mails}'
redis-cli SMEMBERS "$key:schedules:definition" | while read -r id; do
	[ "$(redis-cli HGET "$key:schedule:$id" origin)" = definition ] ||
		redis-cli SREM "$key:schedules:definition" "$id"
done
```

## Wiring: `defineRedis` and `openRedis`

Everything in this part is a bare `TypeError` raised at **wiring time**, or a type error on the object `openRedis` gives back; the sentence names the instance and what to do, and no request produces one. What a *call* on a wired cache, channel, lock, rate limit or idempotency throws is the `RedisError` described above, with the instance's prefix in the key it names: a value refused by `redis.cache.users.set` reads `This value does not match the schema "myapp:prod:user" stores:`, a lock `The lock "myapp:import" is held by somebody else …`, a message `A message on "myapp:prod:user.created" does not match its schema:`. A wired guard's `GuardError` carries the prefixed name, as a cache's `RedisError` does: `enforce on "myapp:prod:login": the limit of 5 per 60000ms is spent; …`, with `definition` `myapp:prod:login`. The headings of the guard entries below say `login`, the name without a prefix.

`redis.ping()` never throws: it answers `{ ok: false, error }`, and that `error` is the same `RedisError`, `code: 'PING_TIMEOUT'`, message `ping: no answer in 2000ms`, whether `openRedis` opened the client or the configuration handed one in.

### Wiring types

#### `Property 'users' does not exist on type 'never'.`

**When:** compiling `redis.cache.users` — or `redis.channels.created` — on an object
whose configuration names more than one instance. The whole line is a
`TS2339`.
**Why:** `redis.cache` and `redis.channels` are the shortcut to the **sole**
instance, and an object that holds several has no sole one: their type is
`never`, measured both ways in this package's type tests, so every key read
off them is this error. It is the compile-time half of
[the refusal below](#cache-this-redis-holds-2-redis-instances-and-this-call-lives-on-one-name-it-as--on-cache-),
which is what a JavaScript call site gets instead.
**Fix:** say which Redis:

```ts
await redis.instances.cache.cache.users.get(id);
await redis.instances.pubsub.channels.created.publish(user);
```

#### `Property 'users' does not exist on type 'CacheScope<Record<never, never>>'.`

**When:** compiling a cache read off an instance that wires **only channels**
— `redis.instances.pubsub.cache.users`. A channel read off a cache-only
instance is the mirror image, and reads
`Property 'created' does not exist on type 'ChannelScope<Record<never, never>>'.`
**Why:** every instance is typed by the modules *it* was given, so an
instance configured with `channels` alone has an empty cache scope —
`Record<never, never>` is that empty module — and no key on it. Usually the
wrong instance named, or a definition exported from the module the other
instance wires.
**Fix:** read it off the instance that wires it:

```ts
const config = defineRedis({
	instances: {
		cache: { uri, prefix: 'myapp', caches },
		pubsub: { uri, prefix: 'myapp', channels },
	},
});

await redis.instances.cache.cache.users.get(id);              // the caches live here
await redis.instances.pubsub.channels.created.publish(user);  // the channels there
```

`RedisOf<typeof config>` is the type of that object, for a function that takes it
as a parameter; it carries the same keys, so the two errors above are what it
refuses too.

#### `Property 'login' does not exist on type 'LimitScope<Record<never, never>>'.`

**When:** compiling `redis.limits.login` — or `redis.idempotency.orders`, whose
mirror image reads `Property 'orders' does not exist on type
'IdempotencyScope<Record<never, never>>'.` — on an instance that wires no
rate limit (no idempotency). With several instances `redis.limits` is `never`
instead: the first entry above, with `limits` for `cache`.
**Why:** the same as for caches: every instance is typed by the modules *it* was
given, and one with no `limits` has an empty scope. Usually the wrong instance
named, `limits` left out of the configuration, or a definition of another kind:
each slot keeps only its own — a rate limit is wired from `limits` alone, an
idempotency from `idempotency` alone, and a cache from `caches`, so
`redis.limits.users` for a cache `users` is this error, whichever slot the
module was passed to.
**Fix:** wire it, and read it off the instance that wires it:

```ts
const config = defineRedis({ uri, prefix: 'myapp', limits, idempotency });
await redis.limits.login.enforce({ ip });
await redis.idempotency.orders.run({ user, key }, () => placeOrder());
```

### Wiring configuration

Everything below is a bare `TypeError` from `defineRedis`, thrown where the
configuration is written — it connects to nothing, so a wrong URI is not one
of them.

The same checks run again in `openRedis`, on the same configuration: a config
is often built in one file and connected in another, and the second is where
the stack trace is useful. **The sentence names the call it came from**, so
the same mistake reads `defineRedis: instance "main" …` from one and
`openRedis: instance "main" …` from the other; every heading below has that
second form, word for word after the colon.

#### `defineRedis: instance "default" has neither uri nor client. Give it one.`

**When:** calling `defineRedis`. A single instance names itself `default`;
with `instances: { … }` the name is the key you wrote.
**Why:** an instance says where its Redis is exactly once. This is nearly
always an environment variable that was not read — `process.env.REDIS_URL` is
`undefined`, so the property is absent.
**Fix:** read it where the application reads its other settings, and fail
there:

```ts
const uri = process.env.REDIS_URL;
if (!uri) throw new Error('REDIS_URL is not set');

export const config = defineRedis({ uri, prefix: 'myapp:prod', caches, channels });
```

#### `defineRedis: instance "default" has both uri and client. Pass the URI to connect to, or the client you already opened.`

**When:** calling `defineRedis` with `uri` **and** `client`.
**Why:** the two differ in who closes what: with a `uri` `openRedis` opens the
client and `close()` gives it back, with a `client` it uses yours and never
closes it. It will not guess which you meant.
**Fix:**

```ts
defineRedis({ client: connection.client, caches, channels });  // yours to close
```

#### `defineRedis: instance "default" has clientOptions beside a client. The client was opened with its own; pass a uri, or drop the options.`

**When:** calling `defineRedis` with `client` and `clientOptions`.
**Why:** `clientOptions` is what `openRedis` hands the driver **when it opens** a
client. A client that is already open cannot take them, so they would be
silently ignored.
**Fix:** give them where the client is made:

```ts
const connection = await connectRedis(uri, { autoReconnect: false });
defineRedis({ client: connection.client, caches, channels });
```

#### `defineRedis: instance "default" has an empty prefix. Leave it out, or give it a name.`

**When:** calling `defineRedis` with `prefix: ''`, or a prefix of spaces —
usually a deployment name read from an environment variable that is unset.
**Why:** an empty prefix would write `:user:ada`, a keyspace that belongs to
no deployment and matches nobody's `SCAN`. No prefix at all is a supported
choice; an empty one is a mistake.
**Fix:**

```ts
defineRedis({ uri, prefix: process.env.REDIS_PREFIX ?? 'myapp:dev', caches });
```

#### `defineRedis: instance "default" wires no cache, no channel, no rate limit, no idempotency, no queue and no presence. Pass the module that exports them, or drop the instance.`

**When:** calling `defineRedis` with no `caches`, `channels`, `limits`, `idempotency`
and `queues`, or with objects that hold no definition in them. (It read
`wires no cache and no channel` before 0.6.0, and stopped at `and no idempotency`
before queues were wired.)
**Why:** definitions are recognised **by shape** — a cache has a `name`, a
`key` function, a numeric `ttl` and a `schema`; a channel has a `name` and a
`schema` and no `ttl`; a rate limit has a `name`, a `key` function, a `limit`
and a `per`; an idempotency is a cache's shape with a numeric `lease`; a queue is a `defineQueue` definition. An object that holds none of those is usually a module
of types only, a default export read as a namespace, or a barrel that
re-exports builders rather than definitions.
**Fix:** pass the module as it is:

```ts
// src/redis/caches.ts
export const users = defineCache({ name: 'user', key: (id: string) => id, ttl: 300, schema });

// src/redis/index.ts
import * as caches from './caches';
import * as channels from './channels';
import * as queues from './queues';

export const config = defineRedis({ uri, caches, channels, limits, idempotency, queues });
```

Anything else in those modules — a schema, a type, a constant — is skipped,
not refused, and so is a definition of another kind: each slot keeps only its
own, so one module may be passed to several slots. A cache passed as `limits`
alone, an idempotency whose `lease` was overwritten with something that is not
a number, a rate limit with no `per`, a queue passed as `caches`: none is wired, and an instance left with
nothing is this error.

#### `defineRedis: instance "default" wires the cache "users" and the rate limit "login" under one name, "user". They would share every key in Redis. Give one of them a name of its own.`

**When:** calling `defineRedis` — or `openRedis`, on a configuration built
elsewhere — with a cache, a rate limit and an idempotency, any two of them,
that have one `name` on one instance. The sentence names both kinds, and the
export keys they are wired under.
**Why:** all three write `<name>:<key>` — a cache a string, a rate limit a
string, an idempotency a hash — so one name is one keyspace. An idempotency
meets the other's string as `WRONGTYPE`, and a cache and a rate limit read and
overwrite each other's values: a cache entry that is not a bucket reads as a
full one, and the bucket's next write replaces the cache entry. Only **names** are compared,
never what a key function would build: two names that differ are fine whatever
their keys look like. Channels are not in this check — a pub/sub name is not a
key — so a channel may be named like a cache. The check is per instance, and
runs at wiring time only; nothing is compared while the application runs.
**Fix:** rename one of them — the **definition's** `name`, not its export:

```ts
export const sessions = defineCache({ name: 'session', /* … */ });
export const sessionLimit = defineRateLimit({ name: 'session.limit', /* … */ });
```

#### `defineRedis: instance "default" wires the cache named "user" twice, under "users" and "people". They would share every key in Redis. Export one of them, or give it a name of its own.`

**When:** calling `defineRedis` (or `openRedis`: the same sentence, from it). The same sentence covers channels, as
`wires the channel named "user.created" twice`, rate limits, as `wires the rate
limit named "login" twice`, and idempotent operations, as `wires the
idempotency named "orders.create" twice`.
**Why:** two exports point at **one** definition, or at two definitions with
the same `name`. Both keys would write the same Redis keys, so one of them is
silently dead: `redis.cache.people.delete(id)` empties what
`redis.cache.users.set(id, value)` wrote. It is a copy-paste in the module that
exports them, and nothing downstream can see it.
**Fix:** one `name` per definition, and one export per definition:

```ts
export const users = defineCache({ name: 'user', key, ttl: 300, schema });
export const people = defineCache({ name: 'person', key, ttl: 300, schema });
```

The **export** name is what the application reads (`redis.cache.users`); the
definition's `name` is what Redis holds. Two definitions may share an export
name across two modules, but never a `name` on one instance.

The check is also **across** the cache, rate-limit and idempotency kinds, which
share `<name>:<key>`: see [the entry above](#defineredis-instance-default-wires-the-cache-users-and-the-rate-limit-login-under-one-name-user-they-would-share-every-key-in-redis-give-one-of-them-a-name-of-its-own).

#### ``defineRedis: `instances` is empty. Give it one, or write the single instance as the configuration itself.``

**When:** calling `defineRedis({ instances: {} })` — typically an
`instances` object built at run time from environment variables that were not
set.
**Why:** the multi-instance shape was used and nothing came out of it. A configuration
with no instance has nothing to wire and nothing to close.
**Fix:**

```ts
defineRedis({ uri, caches, channels });                        // one Redis
defineRedis({ instances: { cache: { uri, caches } } });        // several
```

### Connecting

#### `openRedis: instance "main" has neither uri nor client. Give it one.`

**When:** `await openRedis(config)`, on a `RedisConfig` that did not come from
`defineRedis` — a configuration assembled by hand, or one cast through
`as never`.
**Why:** the checks run again where the clients are opened, so a
configuration built in one file and connected in another is refused at the
call a stack trace points at. **The sentence names the call that raised it**:
the same wiring mistake reads `defineRedis: …` from `defineRedis` and
`openRedis: …` from here, rather than always sending a reader to the wrong
file. Every `defineRedis: …` entry above has this second form.
**Fix:** build the configuration with `defineRedis`, which is where the
check belongs:

```ts
export const config = defineRedis({ uri, caches, channels });
export const redis = await openRedis(config);
```

### Wiring runtime

#### `close: grace is not a duration; a duration is a whole number of milliseconds or a string such as '10m'`

**When:** `redis.close({ grace })` with a value that is not a duration. The returned promise rejects with a `TypeError` and closes nothing; the value is not printed.
**Why:** `grace` is a duration: a whole number of milliseconds, or a string with a unit.
**Fix:**

```ts
await redis.close({ grace: '10s' });
```

#### `cache: this Redis holds 2 Redis instances, and this call lives on one. Name it, as { on: 'cache' }.`

**When:** reading `redis.cache` on an object built from `instances: { … }` with
more than one of them. `redis.channels`, `redis.limits` and `redis.idempotency`
throw the same sentence under their own names, and so does `redis.lock` when no
`{ on }` was given.
**Why:** those five are the shortcut to the **sole** instance. With several
there is no sole one, and guessing is how a write lands on the wrong Redis —
so their type is already `never`, and this is what a JavaScript call site, or
one that went through an `any`, gets at run time.
**Fix:** name the instance:

```ts
await redis.instances.cache.cache.users.get(id);
await redis.instances.pubsub.channels.created.publish(user);
await redis.instances.cache.limits.login.enforce({ ip });
await redis.lock('import', importEverything, { on: 'cache' });
```

A single instance is named `default`, so `redis.instances.default.cache`
and `redis.cache` are the same object.

#### `lock: this Redis has no instance named "events". It wires "cache", "pubsub".`

**When:** `redis.lock(key, work, { on })` with a name the configuration does
not hold. It comes back as a **rejection**, not a synchronous throw, so one
`catch` covers it and whatever the work does.
**Why:** the names are the keys of `instances` in the configuration — not the
host, not the database number. `{ on: 'events' }` does not compile; this is the
run-time half of that, for a name that came from a variable or a cast.
**Fix:**

```ts
await redis.lock('import', importEverything, { on: 'cache' });  // a key of `instances`
```

Reading `redis.instances.<name>` for a name that is not there does not throw:
it does not compile, and gives `undefined` where the types were bypassed.

#### A key, a channel or a lock is not where you expect it in `redis-cli`

**When:** looking for a value the application says it wrote, and getting
`(nil)`.
**Why:** the instance's prefix is in front of everything it writes, and a
cache's, a rate limit's and an idempotency's key is `<name>:<key>` — a cache wired as `users` with `name: 'user'`
under `prefix: 'myapp:prod'` writes `myapp:prod:user:ada`, and the channel
`user.created` is published on `myapp:prod:user.created`. The lock is the one
that surprises: `withLock` writes `` `lock:${key}` `` itself
and the wiring hands it the already-prefixed key, so the prefix lands **inside**
`lock:` — `lock:myapp:prod:import`, never `myapp:prod:lock:import`. Both are
measured in the specs.
**Fix:** ask the object for the string rather than spelling it by hand:

```ts
redis.cache.users.keyFor('ada');       // 'myapp:prod:user:ada'
redis.limits.login.keyFor({ ip });     // 'myapp:prod:login:203.0.113.7'
redis.channels.created.name;           // 'myapp:prod:user.created'
redis.instances.default.prefix;        // 'myapp:prod'  — a lock is `lock:${prefix}:${key}`
```

A definition is never renamed in place: the prefix is applied to a copy, so
two objects may wire one definition under two prefixes, and a staging process
and a production one share the module without sharing a keyspace.

#### Every rate limit starts full again, or a retried request ran twice, after moving to the wired guards

**When:** right after an application moves a guard from
`bindRateLimit(client, login)` / `bindIdempotency(client, orders)` to
`redis.limits.login` / `redis.idempotency.orders`, on an instance with a
`prefix`. Callers who were at their limit get through; a client's retry of a
request that ran just before the deploy runs **again**.
**Why:** a guard bound by hand writes `login:<ip>`; a wired one writes
`<prefix>:login:<ip>`. The new code looks under keys the old code never wrote,
so it sees no count and no stored result. Nothing is lost — the old keys sit
there until they expire — they are simply not read.
**Fix:** none is needed beyond knowing it: the counts rebuild within `per`, and
an idempotency record is only needed for a retry that arrives within its `ttl`.
Move at a quiet moment. To carry on *without* the restart, leave the instance
without a `prefix` (the keys are then the same), or keep binding by hand. Check
what was written with `keyFor`:

```ts
redis.limits.login.keyFor({ ip });      // 'myapp:prod:login:203.0.113.7'
bindRateLimit(client, login).keyFor({ ip });  // 'login:203.0.113.7'
```

### Closing

#### `defineRedis: instance "default" wires the queue named "mails" twice, under "mails" and "outbox". They would share every key in Redis. Export one of them, or give it a name of its own.`

**When:** calling `defineRedis` (or `openRedis`) with `queues` whose module
exports one definition under two keys, or two definitions with one `name`.
**Why:** a queue's keys are built from its `name` alone, so both exports would
read and write the same jobs: a worker on one would run what the other added.
**Fix:** one `name` per definition, one export per definition:

```ts
export const mails = defineQueue({ name: 'mails', schema });
export const outbox = defineQueue({ name: 'outbox', schema });
```

#### `defineRedis: instance "default" wires the cache "users" and the queue "mails" under one name, "mail". One name means one thing on an instance. Give one of them a name of its own.`

**When:** calling `defineRedis` (or `openRedis`) with a queue and a cache, a
rate limit or an idempotency that have one `name` on one instance. The kinds in
the sentence are the two that met, in the order cache, rate limit, idempotency,
queue.
**Why:** a queue's keys (`queue:{<name>}:…`) do not meet a cache's byte for
byte, but one name is refused to mean one thing per deployment. Only names are
compared.
**Fix:** rename the **definition's** `name`, not its export:

```ts
export const mails = defineQueue({ name: 'mail.jobs', schema });
```

#### `defineRedis: instance "default" has a prefix with braces, and it wires queues; a queue's name is its keys' hash tag, so the prefix in front of it cannot hold any.`

**When:** calling `defineRedis` (or `openRedis`) with a `prefix` holding `{` or
`}` on an instance that wires `queues`. An instance without queues keeps
accepting any prefix.
**Why:** a queue's storage name, prefix included, is the hash tag of its keys
(`queue:{<prefix>:<name>}:…`), so a brace in the prefix would split the tag and
the keys would no longer share one cluster slot.
**Fix:** drop the braces from the prefix:

```ts
defineRedis({ uri, prefix: 'myapp:dev', queues });   // not 'myapp:{dev}'
```

#### `add on "mails": the Redis is closed`

**When:** `add`, `addMany` or `finished` on a queue from `redis.queues`, after
`redis.close()` reached its second phase; the same sentence with `addMany on`
or `finished on`. It rejects with a `QueueError` of code `CLOSED`.
**Why:** `redis.close()` runs in two phases. First the queues refuse `work` and
close their workers, giving each the `grace`; jobs in flight can still `add`
and a `finished` stays pending. Then the queues refuse `add`, `addMany` and
`finished`, and end every `finished` still waiting. The admin calls (`get`,
`list`, `counts`, `retry`, `remove`, `cancel`) are never refused, so a status
page keeps answering. An `addMany` refused between chunks keeps what it already
wrote. A queue bound by hand, not wired, is never refused.
**Fix:** stop adding before the close, and close last:

```ts
const redis = await openRedis(config);

process.once('SIGTERM', async () => {
  server.stop();                          // no new request adds a job
  await redis.close({ grace: '10s' });    // last: workers drain, then the clients close
});
```

A job added from another job's handler during the grace is fine.

#### `work on "mails": the Redis is closing`

**When:** calling `work` on a wired queue once `redis.close()` began; the
sentence ends `closed` when it finished. It throws a `QueueError` of code
`CLOSED`.
**Why:** `work` is refused from the first phase, so a worker can never start
beside a close that is already stopping the others. The running workers get
the `grace` to finish, then their jobs are aborted with `CLOSED` as the signal's
reason.
**Fix:** start every worker at boot, before the signal handler can fire, and
let the handler's `await redis.close({ grace })` be what stops them:

```ts
redis.queues.mails.work(handler);
process.once('SIGTERM', () => redis.close({ grace: '10s' }));
```

#### `finished on "mails": job "receipt:42" was pending when the Redis closed`

**When:** a `finished(id)` still waiting when `redis.close()` reached its
second phase. It rejects with a `QueueError` of code `CLOSED`.
**Why:** the job did not finish within the `grace`, so the close ends the wait
rather than leave a listener on a connection it is about to close. A job that
completes during the grace resolves its `finished` with the result, never
`CLOSED`.
**Fix:** give the workers enough `grace` to finish what is in flight, and treat
this as "unknown": read the job after a restart with `get`, which is never
refused:

```ts
await redis.close({ grace: '30s' });
// next boot
const job = await redis.queues.mails.get('receipt:42');
```

#### The process does not exit, or the connection count climbs

**When:** after the work is done — a script that hangs instead of exiting, or
a long-running process whose `CLIENT LIST` on the server keeps growing.
**Why:** the subscriptions of a client share **one connection duplicated from
it**, and one nobody closes keeps that socket open. `openRedis` records each
subscription it starts, so `redis.close()` closes the ones nobody did, then the
clients it opened — in that order, because unsubscribing on a closed client
is an error nobody asked for. A subscription started on an object that is never
closed outlives everything.
**Fix:** close the subscription where it ends, and the object where the process
does:

```ts
await using redis = await openRedis(config);

const running = await redis.channels.created.subscribe((user) => console.log(user.email));
await running.close();     // or hold it with `await using`, or leave it to `redis.close()`
```

`close()` is idempotent, on the subscription and on the object, so an early
close and the object's own close cannot collide.

#### A client the configuration handed in is still open after `redis.close()`

**When:** `await redis.close()`, or the end of an `await using` block, on an
instance configured with `client:` rather than `uri:`.
**Why:** deliberate, and measured: `close()` gives back what `openRedis` **opened**. A
client an application opened itself is usually shared with something else, so
taking it away at its shutdown would break whatever holds it too. The
subscriptions it started on that client are still closed — those are
its.
**Fix:** close it where it was opened:

```ts
const connection = await connectRedis(process.env.REDIS_URL!);
const redis = await openRedis(defineRedis({ client: connection.client, caches, channels }));

await redis.close();          // subscriptions closed, the client untouched
await connection.close();   // yours, so yours to give back
```

## Rate limits and idempotency

The next four parts are `defineRateLimit`, `bindRateLimit`, `defineIdempotency` and `bindIdempotency`. They throw their own error, `GuardError`, not
`RedisError`: a `code` of `RATE_LIMITED` or `COST` from a rate limit, `IN_PROGRESS`, `MISMATCH`, `INVALID` or `LEASE_LOST` from an idempotent `run`, and the
`definition` it happened on — its `name`, never the key it built, the params, a fingerprint or a result, which came from a request. `RATE_LIMITED` and `IN_PROGRESS` also
carry `retryAfter`, in milliseconds. An error thrown by your own `work` passes through `run` untouched. The four functions check a definition before anything is sent, and throw a plain `TypeError`:
those are mistakes in the code. The headings say `defineRateLimit` and `defineIdempotency`; the same refusal from a `bind*`, for a definition written by hand, names that call instead.

## Rate limits and idempotency: configuration

### `defineRateLimit: a rate limit needs a name, for its keys`

**When:** at import, on a definition whose `name` is `''`.
**Why:** a stored key is `<name>:<key(params)>`. Without a name, two limits
over the same params would count into one bucket.
**Fix:** name it after what it limits, and give each limit its own name.

```ts
defineRateLimit({ name: 'login', key: (p: { ip: string }) => p.ip, limit: 5, per: 60_000 });
```

### `defineRateLimit: "login" has no key function; it builds the rest of the key from the params`

**When:** at import, on a definition whose `key` is not a function — usually
a string written where a function was meant, past a cast.
**Why:** the key is built from the params of each call; a fixed string would
put every caller in one bucket.
**Fix:**

```ts
key: (p: { ip: string }) => p.ip,
```

### `defineRateLimit: "login" has a limit of 0; it is a whole number of requests, and must be at least 1`

**When:** at import, on a `limit` that is 0, negative, fractional, `NaN` or
infinite. The message quotes the value it was given.
**Why:** `limit` is how many requests `per` allows. A fraction of a request is
not a request; to allow one every two minutes, say so with `per`.
**Fix:**

```ts
// Not `limit: 0.5, per: 60_000`:
defineRateLimit({ name: 'digest', key, limit: 1, per: 120_000 });
```

### `defineRateLimit: "login" has a per of 0.5; it is a whole number of milliseconds, and must be at least 1`

**When:** at import, on a `per` that is not a whole number of at least 1.
**Why:** `per` is the window in milliseconds; the script counts in whole ones.
**Fix:** write it in milliseconds — `per: 60_000` for a minute,
`per: 3_600_000` for an hour.

### `defineRateLimit: "login" has a burst of 0; it is a whole number of requests, and must be at least 1`

**When:** at import, on a `burst` that is given and is not a whole number of
at least 1.
**Why:** a burst of 0 would allow nothing, ever.
**Fix:** leave it out for the default, which is `limit`, or give a whole
number.

### `defineRateLimit: "archive" has a burst of 1000000 and a per of 31536000000ms; burst × per must be at most 9007199254740 for the script to count exactly`

**When:** at import, when `burst × per` is above 9,007,199,254,740 — here a
burst of a million over a year. `burst` defaults to `limit`, so a very large
`limit` with no `burst` hits it too; the message quotes the burst it used.
**Why:** the script counts in exact integers, in units of 1/limit of a
microsecond: a full bucket is `burst × per × 1000` of them. A Lua number
holds whole numbers exactly only up to `Number.MAX_SAFE_INTEGER`, and past
that the count would drift. The rate itself is never the problem — any
number of requests per millisecond counts exactly.
**Fix:** a smaller burst, or a shorter `per` at the same rate:

```ts
// A thousand a day, any thousand at once — not a million a year:
defineRateLimit({ name: 'archive', key, limit: 1_000, per: 86_400_000 });
```

### `defineRateLimit: "login" would take longer than ten years to refill from empty (burst × per ÷ limit); check that per is in milliseconds`

**When:** at import, when `burst × per ÷ limit` — how long an empty bucket
takes to fill — is more than ten years of milliseconds.
**Why:** nobody means that; it is almost always `per` written in a smaller
unit than milliseconds. It is a plausibility check, not an exactness one:
the bound above is that.
**Fix:**

```ts
per: 60_000,   // a minute — not 60e9
```

### `defineIdempotency: an idempotent operation needs a name, for its keys`

**When:** at import, on a definition whose `name` is `''`.
**Why:** a stored key is `<name>:<key(params)>`. Without a name, two
operations keyed by the same client key would replay each other's results.
**Fix:** name it after the operation — `orders.create`, `payments.charge`.

### `defineIdempotency: "orders.create" has no key function; it builds the rest of the key from the params`

**When:** at import, on a `key` that is not a function.
**Why:** the key is built from each call's params; a fixed string would make
every request after the first a replay of it.
**Fix:**

```ts
key: (p: { user: string; key: string }) => `${p.user}/${p.key}`,
```

### `defineIdempotency: "orders.create" has a ttl of 0.5; it is a whole number of seconds, and must be at least 1`

**When:** at import, on a `ttl` that is 0, negative, fractional, `NaN` or
infinite. The message quotes the value it was given.
**Why:** `ttl` is Redis's `EXPIRE`, in whole **seconds**, as `defineCache`'s
is in `@softistx/redis`. A `ttl` written in milliseconds is not refused — it is
just a thousand times too long — so check the unit when it looks large.
**Fix:**

```ts
ttl: 86_400,   // a day, in seconds
```

### `defineIdempotency: "orders.create" has a lease of 0; it is a whole number of milliseconds, and must be at least 1`

**When:** at import, on a `lease` that is given and is not a whole number of
at least 1.
**Why:** `lease` is how long the in-flight marker lives, in **milliseconds**.
**Fix:** leave it out for the default of 10 s, or give it in milliseconds.
The heartbeat renews it while `work` runs, so it need not cover the work —
only how long a crashed run may hold the key; keep it above the longest the
event loop may be blocked or Redis unreachable:

```ts
lease: 30_000,
```

### `defineIdempotency: "orders.create" has no schema; a stored result is checked against one both ways`

**When:** at import, on a definition with no `schema`, or one that is not a
zod schema.
**Why:** every result is parsed on the way in and on every replay; there is
no unchecked mode.
**Fix:** describe the result, however small:

```ts
schema: z.object({ orderId: z.string() }),
```

## Rate limits: runtime

### `enforce on "login": the limit of 5 per 60000ms is spent; retryAfter says when to try again`

**When:** `enforce` was called on a spent limit. It is a `GuardError` with
code `RATE_LIMITED`.
**Why:** that is what `enforce` is for. Nothing was counted.
**Fix:** answer it — in HTTP, a 429 with `Retry-After` in whole seconds,
rounded up:

```ts
if (error instanceof GuardError && error.code === 'RATE_LIMITED') {
	return new Response('Too many requests', {
		status: 429,
		headers: { 'Retry-After': String(Math.ceil((error.retryAfter ?? 0) / 1000)) },
	});
}
```

Or use `consume`, which returns the denial instead of throwing it.

### `consume on "login": a cost must be a whole number from 1 to the burst of 5`

**When:** `consume` or `enforce` (the message names which) got a cost of 0, a
fraction, `NaN`, or more than the burst. It is a `GuardError` with code
`COST`, the promise rejects, and nothing is sent to Redis.
**Why:** a cost above the burst could never be allowed — no bucket holds
more — and a cost of 0 counts nothing, which is what `peek` is for. The
message quotes the bounds, never the cost, which may have come from a
request.
**Fix:** check the cost where it comes from, or clamp it and answer 400:

```ts
const cost = Math.ceil(rows / 100);
if (cost > (exportLimit.burst ?? exportLimit.limit)) {
	return new Response('Export fewer rows at once', { status: 400 });
}
await exports.consume({ org, user }, cost);
```

### `peek on "login": a cost must be a whole number from 0 to the burst of 5`

**When:** `peek` got a fraction, a negative number, `NaN`, or more than the
burst. It is a `GuardError` with code `COST`.
**Why:** as for `consume`, except that `peek` also takes 0, to read the
bucket as it is.
**Fix:** `peek(params, 0)` for the state, `peek(params, n)` for whether a
cost of `n` would be allowed.

### `consume on "login": Redis did not answer within 200ms; the script may still run, and count this cost`

**When:** `consume` or `enforce` (the message names which) was given
`{ timeoutMs: 200 }`, and Redis had not answered by then — a slow or busy
server, a failover, a reconnect. A `GuardError` with code `TIMEOUT`;
`definition` is the limit's name, and the message never holds the key. For
`peek` it ends `… nothing was counted`.
**Why:** the timeout stops the wait, not the script: it was sent, Bun's
client cannot withdraw it, and Redis runs it when it gets to it. So the cost
**may have been counted** after all — or not, if the connection was lost.
**Fix:** decide per route what a limit that could not be checked in time
means, and remember the request may have been counted either way:

```ts
try {
	await login.enforce({ ip }, 1, { timeoutMs: 200 });
} catch (error) {
	if (!(error instanceof GuardError)) throw error;
	if (error.code !== 'TIMEOUT') throw error; // RATE_LIMITED: answer 429
	// Fail open, and log it: Redis is slow, the login goes through.
	console.warn(error.message);
}
```

If timeouts are frequent, the deadline is shorter than the round trip under
load: measure the server's latency (`redis-cli --latency`) before lowering
the stakes of the limit.

### `consume on "login": timeoutMs is a whole number of milliseconds, 1 or more`

**When:** `consume`, `enforce`, `peek` or `run` (the message names which)
got a `timeoutMs` of 0, a negative number, a fraction, `NaN`, `Infinity` or
a string such as `'200ms'`, past the types. A bare `TypeError`: the promise
rejects before anything is sent. The message quotes no value.
**Fix:** milliseconds as a whole number, or leave it out — `undefined` too —
for no deadline:

```ts
await login.consume({ ip }, 1, { timeoutMs: 200 });
```

### `consumeRateLimit` errors: a bad policy, `cost`, `timeoutMs` or a spent deadline

**When:** a `consumeRateLimit(client, { key, limit, per, … })` call rejects with
one of:
- `consumeRateLimit: the call has a limit of 0; it is a whole number of requests, and must be at least 1`
  (also `per`, `burst`, and the burst × per bounds), or `consumeRateLimit: a rate limit needs a key`: a bare `TypeError`, before anything is sent.
- `consumeRateLimit on "per-call limit": a cost must be a whole number from 1 to the burst of 3`: `GuardError` `COST`.
- `consumeRateLimit on "per-call limit": timeoutMs is a whole number of milliseconds, 1 or more`: a `TypeError`.
- `consumeRateLimit on "per-call limit": Redis did not answer within 200ms; the script may still run, and count this cost`: `GuardError` `TIMEOUT`.

**Why:** the policy comes with the call, so a value read from a plan or a
request is checked at the call, not at import. The quoted name is the call's
`name` (default `'per-call limit'`); the key is never in a message.
**Fix:** pass whole numbers (`per` in milliseconds), a `cost` from 1 to the
burst and a `timeoutMs` of 1 or more; on `TIMEOUT` the cost may still have
been counted, as for `consume`.

```ts
await consumeRateLimit(client, { key: `api:${id}`, name: 'api', limit: 100, per: 60_000, cost: 1, timeoutMs: 200 });
```

### A limit allows more than `limit` requests in its first `per`

**When:** `limit: 5, per: 60_000`, and a caller makes 9 requests in the first
minute, all allowed.
**Why:** GCRA is a rate, not a counter of fixed windows. A full bucket holds
`burst` (default `limit`) and refills one request every `per ÷ limit`: 5 at
once, then one at 12, 24, 36 and 48 s. Up to `burst + limit − 1` fit in the
first `per`; after that it holds to the rate.
**Fix:** a lower `burst`, if the first `per` matters:

```ts
defineRateLimit({ name: 'login', key, limit: 5, per: 60_000, burst: 2 });
```

### A limit barely limits anything

**When:** a limit that should hold callers to a few requests a minute lets
nearly everything through.
**Why:** `per` is **milliseconds**. `per: 60` is 60 ms, a window short enough
that the bucket refills between requests. Nothing refuses it, because 60 ms is
a legitimate window.
**Fix:**

```ts
per: 60_000,   // a minute
```

### Every limited caller has to wait much longer than `per`

**When:** after the Redis server's clock was moved back — by hand, or by a
failover to a replica whose clock is behind.
**Why:** the clock is the server's `TIME`, deliberately: no host's clock can
refill or empty a bucket. A clock that goes back never refills: each bucket
keeps the latest time it has seen and carries on from there, so two servers
whose clocks disagree by at most one full refill (`burst × per ÷ limit`)
cannot count one stretch of time twice. While the clock is behind that time,
nothing refills, and a spent bucket waits for the clock to catch up. Only
that clock wait is capped, at one full refill; a spent bucket's `retryAfter`
is the clock wait **plus** the usual wait for the requests it needs. A clock
further behind than one full refill finds the bucket full instead — so a
single jump back that far allows one extra burst, and two clocks that far
apart, alternating, allow a full burst at each switch. A `peek` from a
clock that far behind writes nothing, so it is not a promise: once the
clock is back within a full refill, the stored state counts again.
**Fix:** keep the Redis servers' clocks synchronised (NTP). To release every
caller at once after a clock mistake, delete the limit's keys — they hold
nothing else:

```sh
redis-cli --scan --pattern 'login:*' | xargs -r redis-cli del
```

### `WRONGTYPE Operation against a key holding the wrong kind of value`

**When:** `consume`, `enforce` or `peek` on a limit, when a key under its
name — `<name>:<key>` — holds a hash, a list, a set or anything but a string.
This also happens to `run` on an idempotent operation, when its key holds
anything but a hash — the script reads it with `HLEN` — and `forget`
deletes it, as `reset` does.
**Why:** the script reads the key with `GET`, and Redis refuses `GET` on a
key of another type. The error is Redis's own, passed through as Bun's
`RedisError`, not a `GuardError`: nothing was decided. A *string* the script
could not have written is different — it reads as a full bucket and the
next allowed call replaces it.
`reset` does not fail here: it runs `DEL`, which takes any type, so it
deletes the clashing key — somebody else's live data as readily as a
leftover.
**Fix:** give the limit a name no other part of the application uses as a
key prefix, or delete the clashing key if it is left over:

```ts
const loginLimit = defineRateLimit({
	name: 'ratelimit:login', // not 'login', which the sessions also use
	key: (p: { ip: string }) => p.ip,
	limit: 5,
	per: 60_000,
});
```

## Idempotency: runtime

### `run on "orders.create": the same key is still running; retryAfter is when its lease lapses unless renewed`

**When:** `run` found the key taken by a run that has not finished — the
client retried before the first request was answered, or sent two at once —
and either no `wait` was given, or the first run was still going when it ran
out. It is a `GuardError` with code `IN_PROGRESS` and `retryAfter`, the
milliseconds before the running call's lease lapses **if it stops being
renewed**. `work` was not called.
**Why:** running it beside the first is what idempotency exists to prevent,
and there is no result yet to replay. A live run renews its lease every
third of it, so `retryAfter` is not when the work will finish: it is the
longest a crashed run can hold the key.
**Fix:** give `run` a `wait`, so most repeats get the replay rather than
this error, and answer what is left with 409 and `Retry-After`, in whole
seconds rounded up:

```ts
try {
	return await orders.run(who, work, { fingerprint: body, wait: 2_000 });
} catch (error) {
	if (error instanceof GuardError && error.code === 'IN_PROGRESS') {
		return new Response('Still running', {
			status: 409,
			headers: { 'Retry-After': String(Math.ceil((error.retryAfter ?? 0) / 1000)) },
		});
	}
	throw error;
}
```

If it keeps coming long after the first request, a run is holding the key
without finishing: `work` is stuck — the renewals keep its key alive for as
long as it runs — or a process died mid-work, and the key frees itself once
`retryAfter` has passed. `forget` frees it at once, when you know which.

### `run on "orders.create": this key was first used with a different fingerprint; a repeat must send the same request`

**When:** the key was first used with one fingerprint and this call has
another — or has one where the first had none, or the reverse. It is a
`GuardError` with code `MISMATCH`, whether the first run has finished or is
still running. `work` was not called.
**Why:** a key reused for a different request would otherwise be answered
with the first request's result.
**Fix:** a client error: answer 422. If identical requests get it, the
fingerprint is not stable — it was built from a re-serialised object, or
includes something that changes per attempt (a timestamp, a request id).
Fingerprint the raw body:

```ts
const body = await request.text();
await orders.run({ user, key }, () => placeOrder(JSON.parse(body)), { fingerprint: body });
```

### `run on "orders.create": the result does not match the schema, so it was not stored (invalid_type)`

**When:** `work` returned something the definition's schema refuses. It is a
`GuardError` with code `INVALID`; the key was given back, so the next call
runs `work` again. The parenthesis lists zod's issue codes.
**Why:** a result is only stored as the schema gives it back, so that every
replay can read it.
**Fix:** make `work` return what the schema accepts, or widen the schema. The
codes only say what kind of mismatch; to see where, parse the value yourself
in a test — the message never carries zod's messages or paths, which can
quote the value.

```ts
console.log(createOrder.schema.safeParse(await placeOrder(body)).error?.issues);
```

### `run on "orders.create": the result does not match the schema once stored as JSON, so it was not stored (invalid_type)`

**When:** `work`'s result matched the schema, but after `JSON.stringify` and
`JSON.parse` it no longer does. Code `INVALID`; the key was given back.
**Why:** a result is stored as JSON and parsed again on each replay. A
`z.date()` becomes a string on the way; a transform whose output its own
input does not accept cannot be parsed twice. Refusing now is better than
storing a result that every replay for the whole `ttl` would refuse.
**Fix:** store what JSON keeps:

```ts
schema: z.object({ at: z.iso.datetime() }),   // not z.date()
// and in work: return { at: new Date().toISOString() };
```

### `run on "orders.create": the result has no JSON form, so it was not stored`

**When:** `JSON.stringify` of the parsed result threw or gave nothing — a
`bigint`, a cycle, `undefined`. Code `INVALID`; the key was given back.
**Why:** a result is stored as JSON.
**Fix:** return a JSON value: a `bigint` as a string, `null` rather than
`undefined`.

### `run on "orders.create": the stored result no longer matches the schema, and the work was not run again (invalid_type)`

**When:** a replay found a result the schema, as it is **now**, refuses —
almost always a deploy that changed the schema while results written by the
previous one were still within their `ttl`. Code `INVALID`. The stored result
is kept and `work` was **not** called.
**Why:** the stored result stands for something that already happened.
Treating it as a miss would run `work` a second time — a second order, a
second charge.
**Fix:** make the schema read the old shape — a new field `.optional()` or
with a `.default()` — or rename the operation so old results stay under the
old name. To run a key again deliberately, `forget` it:

```ts
await orders.forget({ user, key });
```

### `run on "orders.create": the stored record is not one this package wrote, and the work was not run again`

**When:** the hash at the key is not one of the two shapes `run` writes —
three fields, a known state, a well-formed fingerprint and token, and an
expiry. A hand edit, a `PERSIST`, or another part of the application using
the same name as a prefix. Code `INVALID`; the record is left alone and
`work` was not called. Also a done result whose value is not JSON.
**Why:** reading an unknown record as free would run `work` again beside
whatever it stood for; reading it as a mismatch would blame the client.
**Fix:** give the operation a name nothing else uses as a prefix, and
`forget` the key once you know what it was.

### `run on "orders.create": the key was taken from this run before it finished (forgotten, or its lease of 30000ms went unrenewed), so a repeat may have run it too; its result was not stored`

**When:** `work` finished, but the key had been taken from this run while it
ran, so nothing was stored. Code `LEASE_LOST`. One of:

- `forget` was called for the key during the run, or something else deleted
  it;
- no renewal reached Redis for a whole `lease`, so the key lapsed — Redis
  unreachable that long, or the event loop **blocked by synchronous work**
  that long, since the renewal timer cannot fire meanwhile. A repeat may then
  have taken the key and run `work` too.

**Why:** the lease is renewed every third of it while `work` runs, and each
renewal checks the key still holds this run's token. Once one finds the key
gone or another run's, nothing can give it back, and storing this result
could overwrite the other run's — so it is refused. `work` itself is not
interrupted.
**Fix:** treat it as "check for a duplicate". Then stop the event loop from
being held for a whole lease: the lease bounds how long a crashed run holds
the key, not how long `work` may take, so the fix is in `work`, not a longer
lease. Yield between chunks of synchronous work, or move it to a `Worker`:

```ts
const { value } = await orders.run(who, async () => {
	const lines: string[] = [];
	for (const [i, row] of rows.entries()) {
		lines.push(render(row)); // synchronous
		if (i % 1_000 === 999) await Bun.sleep(0); // the renewal timer can fire
	}
	return { orderId: await store(lines.join('\n')) };
});
```

Raise `lease` only above the longest Redis may be unreachable, which the
renewals cannot cover; a longer lease also keeps a crashed run's key for
longer.

### `run: a fingerprint is a string or an ArrayBufferView, such as the raw body`

**When:** `fingerprint` was given something else — a number, a plain object —
past the types. A bare `TypeError`; the promise rejects before anything is
sent.
**Why:** the fingerprint is hashed with SHA-256 over exactly the bytes it
stands for — a string's UTF-8, or the bytes an `ArrayBufferView` covers.
Anything else has no one set of bytes: `String(42)` or a re-serialised object
could differ between two identical requests, or agree between two different
ones, and a key reused for another request would then replay the wrong
result. It is a `TypeError` rather than a `GuardError` because the value's
type is the code's mistake, not the client's.
**Fix:** pass the body as text or bytes; to fingerprint an object, pass the
text it was parsed from:

```ts
const body = await request.text();
await orders.run(who, () => placeOrder(JSON.parse(body)), { fingerprint: body });
```

### `run on "orders.create": wait is a whole number of milliseconds, 0 or more`

**When:** `run`'s `wait` was not a whole number of 0 or more — a negative
number, a fraction, `NaN`, `Infinity`, a string such as `'2s'`, or `null` —
past the types. A bare `TypeError`; the promise rejects before anything is
sent. The message quotes no value.
**Fix:** pass milliseconds as a whole number, or leave `wait` out for none:

```ts
await orders.run(who, work, { wait: 2_000 });
```

### `run on "orders.create": timeoutMs is a whole number of milliseconds, 1 or more`

**When:** `run`'s `timeoutMs` was 0, negative, a fraction, `NaN`, `Infinity`
or a string, past the types. A bare `TypeError`, before anything is sent and
before `work` is called; the message quotes no value. The same check as for
the rate limits —
[`consume on "login": timeoutMs is …`](#consume-on-login-timeoutms-is-a-whole-number-of-milliseconds-1-or-more).
**Fix:** milliseconds as a whole number, or leave it out for no deadline:

```ts
await orders.run(who, work, { fingerprint: body, timeoutMs: 500 });
```

### ``run on "orders.create": Redis did not answer within 500ms; `work` was not called; a key it took is released``

**When:** `run` was given `timeoutMs`, and taking the key — or one poll of
`wait` — got no answer in time. A `GuardError` with code `TIMEOUT`, naming
the operation and never the key.
**Why:** the `BEGIN` script was sent and may still run, and take the key for
this run. `run` sends a release under this run's token right behind it, on
the same connection, which Redis runs after it: a key the late `BEGIN` took
is given back, and nothing else is touched. If the release never lands
either — the connection was lost — the key lapses with its `lease`, and a
repeat meanwhile gets `IN_PROGRESS`.
**Fix:** `work` did not run, so the request is safe to retry: answer 503
with a `Retry-After`, and let the client send it again with the same key.

### ``run on "orders.create": Redis did not answer within 500ms; `work` ran, and its result may or may not be stored: a repeat replays it if it was, or runs `work` again once the lease lapses``

**When:** `run` was given `timeoutMs`, `work` returned, and storing its
result got no answer in time. A `GuardError` with code `TIMEOUT`.
**Why:** the store was sent and may still land. If it does, a repeat replays
the result; if not, the key stays running until its `lease` lapses — a
repeat before then gets `IN_PROGRESS` — and a repeat after that runs `work`
again. It is the case of [the same request ran twice](#the-same-request-ran-twice)
with a deadline on it.
**Fix:** answer 503 and let the client retry with the same key, after the
lease if it gets `IN_PROGRESS`; and make `work` safe to repeat where it can
be, as below.

### The same request ran twice

**When:** two requests with the same key both ran `work`.
**Why**, one of:

- the first lost its key — no renewal reached Redis for a whole `lease`
  (Redis unreachable, or the event loop blocked by synchronous work), or it
  was `forget`-ed — and the second arrived after that; the first then failed
  with `LEASE_LOST`;
- the first **threw**, which gives the key back, so the second ran again (by
  design: an error is not a result);
- **Redis failed between `work` and storing its result** — the connection
  dropped, the server refused the write, or the store outlasted `timeoutMs`
  (`TIMEOUT`). The first `run` rejected with
  Redis's own error (see [`Connection closed`](#connection-closed)), after
  `work` had done what it does. Nothing renews the key any more and nothing
  gives it back, so it **may** stay running until its lease lapses: a repeat
  before then gets `IN_PROGRESS`, and one after it runs `work` again. If
  only the reply was lost, the store **may** have happened, and a repeat
  replays the result instead;
- the second came after `ttl` seconds;
- the two keys were not the same: `key(params)` differs, or the two
  definitions have different `name`s.

**Fix:** synchronous work off the event loop, and a `lease` above the
longest outage; a failure that must replay returned as a union
member rather than thrown; a longer `ttl`. `keyFor(params)` shows the key a
call would use. A Redis error from `run` means the work **may** have
happened: make `work` itself safe to repeat where it can — an upsert on an id
you derive from the key, or a provider's own idempotency key:

```ts
await orders.run(who, async () => {
	// The provider refuses a second charge with the same key, whoever sends it.
	const charge = await provider.charge(amount, { idempotencyKey: orders.keyFor(who) });
	return { orderId: charge.id };
});
```

## Quotas

`defineQuota` and `bindQuota` throw `GuardError` from the calls and a bare `TypeError` from the definition. The guide is [Quotas](guide/guard/quotas.md).

### `enforce on "ai.cap": the cap of 200 is spent for this window; retryAfter says when it ends`

**When:** a quota's `enforce` found the window's cap spent. A `GuardError` with code `QUOTA_EXCEEDED`; `definition` is the quota's name, and the message never holds the key.
**Why:** that is what `enforce` is for. Nothing was counted, and `retryAfter` is the milliseconds until the window ends and the count starts again at 0 (00:00 UTC for `'utc-day'`).
**Fix:** answer it, or use `reserve`, which returns the refusal instead of throwing it:

```ts
if (error instanceof GuardError && error.code === 'QUOTA_EXCEEDED') {
	return new Response('Daily quota spent', {
		status: 402,
		headers: { 'Retry-After': String(Math.ceil((error.retryAfter ?? 0) / 1000)) },
	});
}
```

### `reserve on "ai.cap": a cost must be a whole number from 1 to the cap of 200`

**When:** `reserve`, `enforce` or `release` (the message names which) got a cost of 0, a fraction, `NaN`, or more than the cap; `peek` accepts 0 and names "from 0". A `GuardError` with code `COST`. The promise rejects and nothing is sent to Redis.
**Why:** a cost above the cap could never fit, and a cost of 0 counts nothing, which is what `peek(params, 0)` is for. The message quotes the bounds, never the cost.
**Fix:** check the cost where it comes from, or clamp it and answer 400:

```ts
const cost = Math.ceil(tokens / 1000);
if (cost > aiDaily.cap) return new Response('Too large', { status: 400 });
await ai.reserve({ workspaceId }, cost);
```

### `defineQuota: "ai.cap" has a cap of 0; it is a whole number of units, and must be at least 1`

**When:** `defineQuota` (or `bindQuota`, for a definition written by hand, naming that call) was given a definition that could never work. A bare `TypeError`, normally at import. The four messages are:

- `a quota needs a name, for its keys`: `name` is empty or not a string.
- `"ai.cap" has no key function; it builds the rest of the key from the params`.
- `"ai.cap" has a cap of 0; …`: `cap` is not a whole number of at least 1.
- `"ai.cap" has a window of 0; it is 'utc-day' or a whole number of milliseconds, at least 1`: the window is a fraction, 0, a string other than `'utc-day'` (`'day'`), or longer than ten years. A common cause is giving seconds: `window: 86_400` is 86 seconds.

**Fix:**

```ts
defineQuota({ name: 'ai.cap', key: (p: { workspaceId: string }) => p.workspaceId, cap: 200, window: 'utc-day' });
```

### `reserve on "ai.cap": Redis did not answer within 200ms; the script may still run, and count this cost`

**When:** `reserve` or `enforce` was given `{ timeoutMs: 200 }` and Redis had not answered by then. A `GuardError` with code `TIMEOUT`. For `release` the message ends `… and give the units back`; for `peek`, `… nothing was counted`.
**Why:** the timeout stops the wait, not the script, which Bun's client cannot withdraw. A timed-out `reserve` **may have counted**, so the unit may be spent with no work done; a timed-out `release` **may still refund**. You do not have the `period` of a reservation that timed out.
**Fix:** decide per route what an unchecked quota means. Failing open and logging is usual; if the work then fails, a `release` without `period` refunds the current window:

```ts
try {
	await ai.reserve(params, 1, { timeoutMs: 200 });
} catch (error) {
	if (!(error instanceof GuardError) || error.code !== 'TIMEOUT') throw error;
	console.warn(error.message);   // fail open; the unit may or may not be counted
}
```

A `timeoutMs` that is not a whole number of 1 or more is a bare `TypeError`, as for the rate limits.

## Rate limits and idempotency: Redis itself

### `Connection closed`

**When:** any call, while Redis cannot be reached — `consume`, `enforce`,
`peek` and `reset` on a limit, `run` and `forget` on an idempotent operation.
It is Bun's own Redis error, not a `GuardError` nor a `RedisError`. The message depends on the
client's reconnect options; the `code` does not. Measured on Bun 1.4.2, every
one carries `code: 'ERR_REDIS_CONNECTION_CLOSED'`:

| Client | First call | Every call after |
| --- | --- | --- |
| Bun's defaults (reconnects) | `Max reconnection attempts reached`, after about 31 s of retrying | `Connection has failed`, at once |
| `autoReconnect: false` | `Connection has failed`, at once | `Connection has failed`, at once |

Either way, a call already sent when the connection drops rejects with
`Connection closed`, at once; so does a first call on an `autoReconnect: false`
client that never connected.

A server's refusal — `WRONGTYPE` and the like — comes back the same way,
unwrapped, with another `code` (`ERR_REDIS_SERVER_ERROR`).
**Why:** `bindRateLimit` and `bindIdempotency` open no connection of their own, retry nothing and
have no fallback: every step is one script, or a `DEL`, on your `RedisClient`,
and an error from it passes through as it is, not wrapped. Where it happens
in `run` decides what it means:

| Redis failed | `run` | `work` |
| --- | --- | --- |
| taking the key, or polling it during `wait` | rejects with Redis's error. If only the reply was lost, the key **may** be held: repeats get `IN_PROGRESS` for up to a `lease` | not called |
| renewing the lease while `work` runs | nothing: tried again at the next beat | runs on; the lease is lost only if no renewal gets through for a whole `lease` |
| storing the result | rejects with Redis's error. The key **may** stay running until its lease lapses — or, if only the reply was lost, the result **may** be stored, and a repeat replays it | **has run** — see [The same request ran twice](#the-same-request-ran-twice) |
| giving the key back after `work` threw | rejects with `work`'s own error; the key lapses with its lease | threw |

On a limit, a failed check may or may not have counted: the script is one
atomic step, but its reply can be lost after it ran.
**Fix:** answer it where the request is answered — a 503 rather than a 500,
since the request itself was fine — and decide per route whether a limit
that cannot be checked lets the caller through. To fail fast rather than
wait out the reconnects, give the call a `timeoutMs`: it then rejects with
`GuardError` `TIMEOUT` (see
[`… Redis did not answer within 200ms …`](#consume-on-login-redis-did-not-answer-within-200ms-the-script-may-still-run-and-count-this-cost)).

```ts
/** A 503 when Redis cannot be reached; undefined for anything else. */
export function redisUnavailable(error: unknown): Response | undefined {
	const code = (error as { code?: unknown } | null)?.code;
	if (typeof code === 'string' && code === 'ERR_REDIS_CONNECTION_CLOSED') {
		return new Response('Try again shortly', { status: 503, headers: { 'Retry-After': '5' } });
	}
	return undefined;
}
```

It reads `code`, not `name`: Bun does not export its error class, so there is
no `instanceof`, and `name` is `'RedisError'` for a server's refusal too — and
for other libraries' errors, `RedisError` of this package among them — so a check on it
would answer a `WRONGTYPE` from a misconfigured name with 503 instead of the
500 it is.

The [roadmap](roadmap.md#not-planned) says why there is no in-memory
fallback.

## Streams

### `defineStream: a stream needs a name` (or `has no schema`, `has no key function`, `has a maxLen of`, `is approximate without a maxLen`, `has a ttl of 0`)

Bare `TypeError`s from `defineStream` and `bindStream`, before anything is
sent: give the definition a non-empty `name`, a `schema`, a `key` function and,
if you set them, a `maxLen` of at least 1 (required by `approximate`) and a
`ttl` of at least 1 millisecond.

### `This entry does not match the schema the stream "<name>" carries`

`RedisError` with code `INVALID`, thrown by `append` before anything is sent.
Fix the value, or the schema.

### `Entry <id> of the stream "<name>" does not match its schema`

`RedisError` with code `INVALID`, thrown by `range`, `read` or `follow` for an
entry already stored: the schema changed since it was written, or something
else wrote to the key. A `follow` stops at it. Read past it with
`range({ from: '(<id>' })` and a lenient schema, or `trim({ minId })` it away.

### `read on "<name>": block is 0`

`block` waits for at least 1 millisecond; omit it to return at once. A wait
without end is not offered: loop on `read` or use `follow`.

### A `read` with `block` seems to hang other calls

It does not: it waits on a duplicate of your client. If calls still queue,
check that the client passed to `bindStream` is not itself in a blocking
command, and that Redis accepts the extra connection (`maxclients`).

## Unique counts

### `defineUniqueCounter: a unique counter needs a name` (or `has no key function`, `has a ttl of 0`)

Bare `TypeError`s from `defineUniqueCounter` and `bindUniqueCounter`, before
anything is sent: give the definition a non-empty `name`, a `key` function and,
if you set one, a `ttl` of at least 1 millisecond.

### `add on "<name>": an item is a non-empty string`

`add` refuses an empty or non-string item before anything is sent (an empty
string would be counted as one real item). Filter the list first.

```ts
await users.add(params, ...ids.filter((id) => id.length > 0));
```

### `count` is a little off

A HyperLogLog is an estimate with a standard error of 0.81 %. A count of a few
items is exact, a count of millions is not. If you need the exact number or the
items, keep a set instead.

### `CROSSSLOT` on `count` or `merge`

On a Redis Cluster, several keys in one command must share a hash slot. Put a
hash tag in the key.

```ts
key: (p: { tenant: string; day: string }) => `{${p.tenant}}:${p.day}`,
```
