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

## What visitors see

`src/net/outage.ts` asks `/api/status` once when a page has settled, and again
when one of the page's own requests fails on the server's side. While
something is down it asks every 25 seconds. `src/ui/outageStrip.ts` holds the
words, fetched only when there is something to say (`out.*` in the strings):

- a strip under the header on every page with one;
- in the editor, that the work is being kept in this browser, with Download a
  copy. When the account can be reached again the editor saves by itself and
  says so;
- in place of a project or a tifo that could not be read, a page that says it
  was not deleted and opens it when it can. The API answers 503 for these, not
  404, when it is the database that did not answer;
- payments on /pro, and late emails where a code is being waited for.

A page that could not load something loads again once the outage is over,
unless someone is typing on it.

`PLANNED_WORK` and `OUTAGE_NOTE` (.env.example) announce work ahead of time and
say sorry after an outage. Both end by themselves.

## When the server itself is gone

`cloudflare/outage-worker.mjs` runs at Cloudflare as the Worker `tifo-outage`,
on the free plan. It looks at the site every minute and alerts the same phone
topic, and it answers a page request that finds no server with a page in both
languages that tries again every 30 seconds. It is not deployed with the site:
after changing it, upload it again. Its KV binding `STATE` and secret
`PUSH_URL` stay. Its routes are `tifomaker.org/*`, with `/assets/*` and `/api/*`
left out, and they fail open.

## Alerts

Two minutes in, every 30 minutes while it lasts, and once when it is over. By
email to `OUTAGE_ALERT_TO` (or `SECURITY_ALERT_TO`), and as a push to a phone
through the ntfy topic in `OUTAGE_PUSH_URL`. The topic works like a password,
so it stays out of this repository and out of the log.

Every admin sign-in goes out on the same two channels, at once
(`SECURITY-CHECKS.md` section 2).

The first time the server sees a topic it sends one test push. The test button
on the admin page's Security tab sends another.

## Tests

`npm run test:outage` and `node e2e-outage.mjs` (a real browser), both with
`DATABASE_URL` set for the parts that take a real database away.
