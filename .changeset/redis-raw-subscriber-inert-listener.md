---
'@softistx/redis': patch
---

fix(redis): the raw subscriber keeps one listener per channel after its first restore. The first `onconnect` restore subscribed again without dropping the first listener, which stayed on the connection, inert, with one extra SUBSCRIBE per channel. `close()` also closes a connection that opens after its one-second wait, and `redis.close()` closes the subscriptions in parallel, so N channels no longer take about N seconds while Redis is down.
