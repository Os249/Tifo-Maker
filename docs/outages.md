# When something is down

How the site finds out, and who it tells. The reasons are in the comments of
`server/src/outage.ts`.

## What is watched

| Part | How | Down after | Back after |
| --- | --- | --- | --- |
| Database | one row read every 15 s, on a connection of its own | 3 misses | 2 answers |
| Email | how the real emails went | 3 failures in a row | the next one that sends, or 30 quiet minutes |
| Payments | how the real calls to Moyasar went | 2 failures in a row | the next one that answers, or 30 quiet minutes |

`GET /api/status` says what is down. It is answered from memory, so it works
when the database does not. `GET /health` stays a plain "the server is
running": Railway restarts a server whose health check fails, and a restart
needs the database.

While the database is down the pools refuse at once, and a request that fails
carries the header `x-outage: database`.

## Alerts

Two minutes in, every 30 minutes while it lasts, and once when it is over. By
email to `OUTAGE_ALERT_TO` (or `SECURITY_ALERT_TO`), and as a push to a phone
through the ntfy topic in `OUTAGE_PUSH_URL`. The topic works like a password,
so it stays out of this repository and out of the log.

The first time the server sees a topic it sends one test push. The test button
on the admin page's Security tab sends another.

## Tests

`npm run test:outage`, with `DATABASE_URL` set for the part that takes a real
database away.
