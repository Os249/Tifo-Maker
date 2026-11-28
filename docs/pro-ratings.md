# No new free days for now, and what fans rate Pro (28 Nov 2026)

Two things Osamh asked for on 28 Nov 2026: stop giving out the 7 free days
until accounts can be checked by more than an email (a phone number), keeping
the ones already running; and ask an account what it rates Pro when its Pro
ends, so the ratings can be shown on /pro and the home page.
**Everything here is off until its own variable is set.** A deploy of this
code with no new variable changes nothing for a fan.

Tests: `server/test/ratings.test.mts` (`npm run test:ratings`) and
`e2e-pro-ratings.mjs` (`npm run test:ratings-ui`).

## The switches

| Variable | What it does | Default |
| --- | --- | --- |
| `PRO_GIFT_PAUSE=on` | No new 7 days: nobody is offered them and none start, by themselves or from the old Accept button. Gifts already running are untouched. | off |
| `PRO_RATINGS=on` | An account whose Pro has ended is asked once what it rates it. | off |
| `PRO_RATINGS_SHOW=on` | /pro and the home page show the average and the words let through on /admin. | off |

/admin → Pro → "Switches" shows how the server reads each one.

## Switching it on

Deploy first. Then:

1. **`PRO_GIFT_PAUSE=on`**, straight away. **Leave `PRO_AUTO_GIFT` and
   `PRO_GIFT_MAILS` as they are**: they are what keeps the running gifts'
   emails, countdown and end card working. Removing `PRO_AUTO_GIFT` instead
   would bring back the old Accept gift and stop those emails.
2. **`PRO_RATINGS=on`.** From here every account whose Pro ends is asked.
   Accounts whose Pro ended in the last 30 days are asked on their next visit.
3. **`PRO_RATINGS_SHOW=on`**, whenever you like: nothing shows until there
   are 5 ratings, and no fan's words show until you press "Show on the site"
   beside them on /admin → Pro → "Ratings".

To undo any of them, remove its variable. Taking the pause off gives the gift
back exactly as `PRO_AUTO_GIFT` has it: every account that qualified while it
was paused gets its 7 days on its next visit.

## 1. The pause (`PRO_GIFT_PAUSE`)

- **Stops:** a new account's gift, an old account's gift on its next visit,
  an offer made earlier and never started, and the Accept route. No offer row
  is even made (`pro.ts giftFor`).
- **Keeps:** every gift that has started. It runs to its own end, wears the
  crown, gets its three emails (`PRO_GIFT_MAILS`), and says it ended in its
  end card. The pause never touches a pass.
- **Nothing on the site promises the days while it is on:** /api/pro stops
  saying `autoGift` (so the account offer on Post it and the save offer go
  back to their plain words) and says `giftPaused`, /pro drops its question
  about the 7 days, and /legal drops the paragraph that promises them. The
  privacy text about days already given stays, because that data is still
  kept.
- **Not built:** linking a phone number to an account. That is the work the
  pause waits for: a field on the account, an SMS provider to send the code
  (a cost per message, and a sender name registered with the Saudi telecom
  regulator), and the gift's rule changed to ask for a verified number.

## 2. The rating (`PRO_RATINGS`)

- **Who is asked:** an account that holds no Pro now and whose last Pro (the
  7 days, a paid plan, or Pro given by hand) ran out in the last 30 days. Not
  one whose pass was taken back (a refund). Once per ended pass: a question
  put away is not asked again until another Pro of theirs ends, and an
  account that has answered is never asked again (`pro.ts ratingDue`).
- **When:** on a visit of its own, never on top of something else. The 7
  days' end card (which sells) comes first; the rating is the visit after.
- **The sheet** (`ui/proSheets.ts openRatingSheet`): five stars, an optional
  line of the fan's own words (280 characters), and a box, never ticked for
  them, "Show my words on TifoMaker with my username". One blue button,
  "Send my rating", and "Not now" beside it. Nothing is sold on it.
- **Who can rate:** only an account that has had Pro. The server checks; a
  browser cannot rate for an account that never held a pass.
- **Kept** (`pro_ratings`, one row per account): the stars, the words, when
  the box was ticked, the language, which pass it was about. It goes with the
  account when it is deleted, and it is in the account's data export.

## 3. Showing them (`PRO_RATINGS_SHOW`)

- **The average counts every rating**, good or bad, and is shown only once
  there are 5 (`pro.ts RATING_MIN_SHOWN`): fewer says more about those few
  fans than about Pro. It is never rounded up beyond one decimal.
- **A fan's words are shown only with two yeses:** the fan's own tick, and
  yours on /admin → Pro → "Ratings" ("Show on the site" / "Take down"). If
  the fan changes the words or takes the tick off, your yes is dropped.
- **/pro:** "What fans rate Pro": the stars, "4.2 out of 5", how many
  ratings, and up to 6 fans' words with their usernames. On sale it sits
  right under the price list.
- **Home page:** one row above the last call, leading to /pro.
- Nothing here is written by the site. No rating is ever made up, weighted
  or hidden from the average: that is what makes it worth showing, and
  showing only the good ones as if they were all of them would be a
  misleading advertisement (E-Commerce Law art. 11; see
  `docs/pro-turnaround.md`, "Legal reading").

## Privacy

/legal's privacy section gained "If you rate Pro" (shown while `PRO_RATINGS`
is on): what is kept, that the stars count in the average without a name,
and that words and a username are shown only after the fan's own tick and
can be taken down on request. The tick is the consent, and its time is kept
(`show_ok_at`).

## Not done here, on purpose

- Nothing was switched on, and no gift or pass was touched.
- No email asks for a rating: it is asked on the site only.
- An account cannot yet change its rating from the account page (sending
  again through the sheet replaces it; the sheet only opens when asked).
