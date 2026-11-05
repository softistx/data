# Health

`mongo.ping()` asks every database the Mongo wires whether it answers, at once,
and reports each under its name. It is written for a health endpoint: it
never throws, and it answers within its deadline whatever the servers do.

```ts
import { defineMongo, openMongo } from '@softistx/mongo';
import * as collections from './models';

export const mongo = await openMongo(
	defineMongo({ uri: process.env.MONGO_URI!, collections }),
);

app.get('/health', async (c) => {
	const databases = await mongo.ping({ timeoutMS: 1_000 });
	const up = Object.values(databases).every((result) => result.ok);
	return c.json(
		Object.fromEntries(
			Object.entries(databases).map(([name, result]) => [
				name,
				result.ok ? { ok: true, latencyMs: result.latencyMs } : { ok: false },
			]),
		),
		up ? 200 : 503,
	);
});
```

## What it reports

`Record<DbName, PingResult>`, where `PingResult` is the type a `connectMongo`
connection's own `ping` answers with —
`import type { PingResult } from '@softistx/mongo'`:

| Result | Means |
| --- | --- |
| `{ ok: true, latencyMs }` | the server answered `ping`, in that many milliseconds |
| `{ ok: false, error }` | it did not, within `timeoutMS`; `error` is the driver's — `MongoOperationTimeoutError` for a server too slow (below mongodb 7.8; from 7.8 on it is always the `ConnectionError` timer), `MongoNetworkError` or `MongoServerSelectionError` for one that is gone — or a `ConnectionError`, `ping: no answer in 1000ms`, when the deadline plus a 250 ms grace passed first |

The keys are the database names the configuration gave, `default` when it
named none, and the types know them: `health.main` on a Mongo with no `main`
does not compile.

Keep `error` in the log and out of the response: a driver error can name the
host it tried.

## Options

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `timeoutMS` | `number` | `2000` | The deadline for each database, and for the whole call, since they run at once. Spelt as the driver spells it |

## Which Mongo, which client

Every Mongo answers — the one `openMongo` returned, one from `as` or
`withSession`, one inside a transaction — because they share the databases.
The ping carries no session and no actor.

Every database is pinged by the same `ping`, raced against a timer set at
`timeoutMS` plus a 250 ms grace, so the driver's own
`MongoOperationTimeoutError` still wins whenever the driver honours the
deadline. From mongodb 7.8 on the driver ignores `timeoutMS`, so a
server too slow is always reported by the timer, as a `ConnectionError`. The timer is there because `timeoutMS` does not bound server
selection (measured on mongodb 7.6.0): a client that was **never connected**
makes its connect on the first command, and a connected client that has just
lost its server makes its second ping wait `serverSelectionTimeoutMS` (30 s by
default). The bare `ping: no answer in …` `ConnectionError` is the timer's.

A failed first connect has a second consequence: the driver **closes the
client for good**. Every later command throws `MongoTopologyClosedError` at
once, and so does every later `ping`, whether the server came back or not.
Connect a client before handing it to the configuration:

```ts
const client = await new MongoClient(uri).connect();
const mongo = await openMongo(defineMongo({ client, collections }));
```
