# The admin dashboard

`/admin` is where the owner sees and runs the site. The page is behind the admin
password (`AI_ADMIN_PASSWORD`); `/admin.js` is served only to someone signed in,
and every endpoint below checks again for itself.

## Finding your way in the code

`server/src/adminPage.ts` starts with a map of the files. In short:

| To change | Look in |
|---|---|
| a screen | `server/src/admin/client/<screen>.ts` |
| the menu, or which screens there are | `TABS` in `server/src/admin/client/nav.ts` |
| the look | `server/src/admin/css.ts` |
| a chart, a card, a list | `server/src/admin/client/ui.ts` |
| a figure of a day | `METRICS` and `SOURCES` in `server/src/dayStats.ts` |

**Add a figure to the days:** one line in `METRICS` (its name, its unit, its group
and how it is counted) and one column in `SOURCES`. The calendar, the day, the
month table, the CSV and "Copy for Claude" all read `METRICS`, so the page needs
no change.

**Add a screen:** one line in `TABS`, and a file with the function that returns
its HTML. Every value that came from outside goes through `esc()`.

The client files are browser JavaScript inside template literals: no backtick, no
dollar-brace, and a backslash is written twice. They become one script, so two
files may not declare the same name; `npm run test:days` checks that.

## What a day is

- **Midnight to midnight in Riyadh**, for everything that is counted as it happens:
  page views, accounts, designs, orders, AI requests.
- **3 AM to 3 AM in Riyadh** (a UTC day), for how many *different* visitors or bots
  came. The key that tells one visitor from another is made new at 00:00 UTC and
  thrown away two days later, so no other count is possible. The page says so
  wherever it shows one.

**`null` is "not recorded" and `0` is "nothing happened".** They are never mixed: a
day before a figure was first kept, or one that cannot be read, answers `null`.
Each day also says whether it is whole (`partial`) and whether the site recorded
nothing for part of it (`gap`). Known outages and their reasons are in
`KNOWN_GAPS`; any other stretch of four hours without a single request, bots
included, is found by itself.

**Visitors and different bots read too low up to 25 December 2026.** Until then the
server took an address of Railway's own network for the visitor's, so people who
came by the same machine with the same browser counted as one (`proxyTrust.ts`,
`CLOUDFLARE.md` section 3). Those days list the figure in `low`, the page writes
"about" in front of it and says why, and a usual day never mixes the two kinds.
The list and the reason are `TOO_LOW` in `dayStats.ts`. Page views, bot requests
and accounts were right all along.

| Figure | How far back |
|---|---|
| Page views, bots, sources, pages | 180 days |
| Different visitors | 180 days, from a number kept each night; too low up to 25 December 2026 |
| Different bots, and bots by name | from 25 December 2026 |
| Accounts, designs, orders, feedback | as long as the site has existed; what was deleted since is not counted |
| Editor steps | 400 days, only visitors who accepted analytics |
| AI requests | 400 days |
| Server errors, failed sign-ins, blocked requests | 30 days |

## Reading it as Claude

"Copy for Claude" at the top of every screen copies that screen as Markdown. The
same figures as JSON, with the admin session's `x-ai-unlock` header:

| Endpoint | Answers |
|---|---|
| `GET /api/admin/days?from=2026-12-01&to=2026-12-25` | a row of figures per day, at most 187 days, the last 30 if nothing is said |
| `GET /api/admin/day?day=2026-12-24` | one day: figures, a usual day beside them, hours, sources, pages, bots, editor steps, public designs |
| `GET /api/admin/overview` | totals, 7 days, leaderboards |
| `GET /api/admin/traffic?days=30` | visitors and page views by source, page, country, device |
| `GET /api/funnel?days=30` | editor steps |
| `GET /api/admin/shares?days=30` | shares |
| `GET /api/admin/ai?days=30` | the AI designer |
| `GET /api/admin/soc` | security |
| `GET /api/admin/pro`, `/pro/orders`, `/pro/members`, … | Pro and money |

`days` and `day` explain themselves: `about` says how to read them, and `metrics`
lists every figure with how it is counted. They hold counts only; no address, no
private title and no visitor key.

## Tests

`npm run test:days` (figures and endpoints; set `DATABASE_URL` for the part on real
tables) and `npm run test:days-ui` (the page in a browser, after `npm run build`).
