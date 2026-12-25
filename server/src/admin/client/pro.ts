/** Pro and launch: who holds Pro, the gift, the founders, the ratings and the switches. */
export const PRO = `
/* ---- pro: who Pro is on for, what is held, and passes by hand ----
   Everything here reads and writes on the server (server/src/proRoutes.ts);
   a grant or revoke is written to the Security tab's audit trail. */
var PRO = null;
var PRO_LOOKUP = null;
var PRO_PLAN_LABEL = { monthly:'Pro monthly', gift:'7-day gift' };
var PRO_MODE_TEXT = {
  off: 'Off: nobody sees Pro; everyone keeps the old AI limits.',
  preview: 'Preview: only the accounts in PRO_PREVIEW_USERS see Pro and its limits.',
  on: 'On: everyone has the new free limits, the gift and the Pro page.'
};
function proTab(){
  var html = '<h2 class="sec">How Pro stands</h2>';
  if (!PRO || PRO.error){
    return html + '<div class="callout bad"><b>Could not load Pro.</b> HTTP ' + esc(String((PRO && PRO.error) || '?')) + '</div>';
  }
  var st = PRO.stats || { gifts:{}, passes:{} };
  html += '<p class="lede">' + esc(PRO_MODE_TEXT[PRO.mode] || PRO.mode) + (PRO.mode === 'preview' ? ' (' + fmt(PRO.previewUsers) + ' account' + (PRO.previewUsers === 1 ? '' : 's') + ')' : '') + '</p>';
  if (PRO.mode === 'preview' && !PRO.previewUsers) html += '<div class="callout warn"><b>Preview with nobody in it.</b> Set PRO_PREVIEW_USERS to your username (comma-separated for more) and redeploy.</div>';
  if (!PRO.throwawayList || !PRO.throwawayList.loaded) html += '<div class="callout bad"><b>The throwaway email list did not load</b>, so no gifts are offered. ' + esc((PRO.throwawayList && PRO.throwawayList.error) || '') + '</div>';
  if (!PRO.cutoutConfigured) html += '<div class="callout warn"><b>Smart cut-out has no provider.</b> It uses AI_CLOUDFLARE_ACCOUNT_ID and AI_CLOUDFLARE_API_TOKEN (the picture backup\\'s). Until both are set, the cut-out button says it is not available.</div>';
  if (!PRO.paymentsOpen && !(ORDERS && ORDERS.status && ORDERS.status.on)) html += '<div class="callout"><b>Payments are not open.</b> /pro is a coming-soon page: it shows no price, asks what a month is worth, and offers "Tell me when Pro opens". The answers are on <a href="#prices">Price research</a>.</div>';

  html += '<div class="grid three">' + proHeadline() + '</div>';
  html += '<p class="note">The people are on <a href="#members">Members</a>; the orders, refunds and how payments are set up are on <a href="#orders">Orders and refunds</a>.</p>';

  html += giftHtml(st.gifts || {});
  html += launchHtml();
  html += turnaroundHtml();
  html += tellMeHtml(st);
  return html;
}

/* ---- the 7-day gift: eligible, shown, started, running ----
   "Gifts offered" used to be the first number here. It counted the accounts
   the server had found eligible, and a row is written the moment an eligible
   account's browser asks for its Pro state, on any page. The offer itself is a
   card on My projects that hides for three days after "Later". So it is named
   for what it is, and the showing is its own step (recorded from 22 Nov 2026). */
function giftHtml(g){
  var top = g.offered || 0;
  var html = '<h2 class="sec">The 7-day gift <span class="hint">all time</span></h2><div class="card"><div class="steps">';
  html += stepRow('Eligible for the gift', top, top, 'verified email, one saved design, never had Pro');
  if (g.seenSince) html += stepRow('Were shown the offer', g.seen || 0, top, 'the card on My projects, or the gift sheet');
  else html += stepRow('Were shown the offer', 0, top, 'the card on My projects, or the gift sheet', true);
  html += stepRow('Started the gift', g.accepted || 0, top, '');
  html += stepRow('On the gift now', g.active || 0, top, 'the 7 days have not run out');
  html += '</div></div>';
  html += '<p class="note">An account becomes eligible when its browser asks for its Pro state, on any page; that is not the same as seeing the offer. '
    + (g.seenSince
      ? 'Showings are recorded since ' + esc(riyadh(g.seenSince)) + '. An offer shown before then counts as shown only if the gift was started, so the second step reads low until the older offers have been seen again.'
      : 'Whether the offer was shown has not been recorded yet: it starts with the first fan who sees the card after this version is live. Until then the share who took the gift cannot be worked out, only that it is at least ' + pct(g.accepted || 0, top) + ' of the eligible.')
    + '</p>';
  return html;
}

/* ---- the "tell me" list and the price question, from before the launch ----
   Answering the price question while signed in adds the account to the "tell
   me" list (the thank-you the question promises). The count used to read
   "Asked to hear when Pro opens", as if each had pressed the button. */
function tellMeHtml(st){
  var via = st.notifyVia || { price: 0, wontPay: 0 }, n = st.notify || 0;
  var pressed = Math.max(0, n - (via.price || 0));
  var html = '<h2 class="sec">Before the launch <span class="hint">all time</span></h2><div class="grid three">';
  html += stat(n, plural(n, 'account', 'accounts'), 'On the tell-me list',
    fmt(via.price) + ' put there by answering the price question, ' + fmt(pressed) + ' by pressing Tell me only',
    'One row per account. Answering the price question while signed in adds the account, so this is not a count of people who asked to be told. ' + fmt(via.wontPay) + ' of them answered "Not for me". The founders were taken from this list at the launch.');
  html += stat((PRICES && PRICES.total) || 0, plural((PRICES && PRICES.total) || 0, 'answer', 'answers'), 'Price answers',
    'from /pro and the card in the editor',
    'One answer per account, or per browser for someone signed out. The medians and every answer are on Price research.');
  html += '</div>';
  return html;
}

function ordersTab(){
  return ordersHtml() + subsHtml();
}
function pricesTab(){
  return pricesHtml();
}


/* ---- the turnaround (22 Nov 2026): the settings, the automatic gift, the Pro funnel ----
   Everything here is read-only. The settings are Railway variables; this only
   says how the server reads them. The funnel's "saw" and "pressed" are the
   consent-gated events (only visitors who allowed counting); "paid" is the
   orders themselves, under the place each checkout named. */
var PROFUNNEL = null;
var PLACE_LABEL = { post: 'Post it', share: 'Share dialog', 'export': 'Export sheet', page: 'The Pro page', giftend: 'After the gift', limit: 'A limit card', account: 'Account page' };
function loadProFunnel(){
  api('/api/admin/pro/funnel?days=' + currentDays).then(function(r){
    PROFUNNEL = r.ok && r.data ? r.data : { error: r.status };
    if (typeof paintSection === 'function') paintSection();
  });
}
function onOff(v){ return v ? '<b>on</b>' : 'off'; }
/* ---- the ratings (28 Nov 2026): what accounts rate Pro once it has ended ----
   The average counts every answer. A fan's words reach the site only when the
   fan ticked the box AND one is let through here. */
var RATINGS = null, RATE_MSG = '';
function loadRatings(){
  api('/api/admin/pro/ratings').then(function(r){
    RATINGS = r.ok && r.data ? r.data : { error: r.status };
    if (typeof paintSection === 'function') paintSection();
  });
}
function starText(n){ var out = ''; for (var i = 1; i <= 5; i++) out += i <= n ? '\u2605' : '\u2606'; return out; }
function ratingsHtml(){
  var html = '<h2 class="sec">Ratings <span class="hint">what accounts rate Pro once it has ended</span></h2>';
  if (!RATINGS) return html + '<p class="note">Loading.</p>';
  if (RATINGS.error) return html + '<p class="note">The ratings could not be loaded (' + esc(String(RATINGS.error)) + ').</p>';
  var R = RATINGS, rows = R.rows || [], c = R.counts || [0, 0, 0, 0, 0];
  html += '<p class="note">' + (R.count ? '<b>' + esc(String(R.average)) + ' out of 5</b> from ' + fmt(R.count) + (R.count === 1 ? ' rating' : ' ratings')
    + ' (5 stars: ' + fmt(c[4]) + ', 4: ' + fmt(c[3]) + ', 3: ' + fmt(c[2]) + ', 2: ' + fmt(c[1]) + ', 1: ' + fmt(c[0]) + '). ' : 'No ratings yet. ')
    + (R.asking ? '' : 'Nobody is being asked: PRO_RATINGS is off. ')
    + (!R.showing ? 'Nothing is shown on the site: PRO_RATINGS_SHOW is off.' : R.count < R.minShown ? 'Nothing is shown on the site until there are ' + esc(String(R.minShown)) + ' ratings.' : 'The average and the words let through are on /pro and the home page.')
    + '</p>';
  if (RATE_MSG) html += '<p class="note" role="status">' + esc(RATE_MSG) + '</p>';
  if (!rows.length) return html;
  html += '<div class="card"><table class="tbl"><thead><tr><th>When</th><th>Account</th><th>Stars</th><th>After</th><th>Their words</th><th>On the site</th></tr></thead><tbody>';
  for (var i = 0; i < rows.length; i++){
    var r = rows[i];
    var site = !r.comment ? '<span class="dim">no words</span>'
      : !r.showOk ? '<span class="dim">did not allow it</span>'
      : !r.username ? '<span class="dim">no account name</span>'
      : (r.approved ? '<b>shown</b> ' : '') + '<button type="button" class="rate-show" data-user="' + esc(r.username) + '" data-show="' + (r.approved ? '0' : '1') + '">' + (r.approved ? 'Take down' : 'Show on the site') + '</button>';
    html += '<tr><td>' + esc(r.at ? new Date(r.at).toLocaleDateString('en-GB') : '') + '</td><td>' + (r.username ? '@' + esc(r.username) : '<span class="dim">gone</span>') + '</td><td>' + starText(r.stars || 0) + '</td><td>'
      + (r.plan === 'gift' ? 'the 7 days' : r.plan === 'monthly' ? 'paid or given Pro' : '') + '</td><td dir="auto">' + esc(r.comment || '') + '</td><td>' + site + '</td></tr>';
  }
  return html + '</tbody></table></div>';
}
function wireRatings(){
  var btns = document.querySelectorAll('.rate-show');
  for (var i = 0; i < btns.length; i++){
    btns[i].addEventListener('click', async function(e){
      var b = e.currentTarget;
      b.disabled = true;
      var r = await post('/api/admin/pro/ratings/show', { username: b.getAttribute('data-user'), show: b.getAttribute('data-show') === '1' });
      RATE_MSG = r.ok ? (b.getAttribute('data-show') === '1' ? 'Shown on the site (within a minute).' : 'Taken down.') : 'That did not work (' + ((r.data && r.data.error) || r.status) + ').';
      loadRatings();
    });
  }
}
function turnaroundHtml(){
  if (!PRO || PRO.error) return '';
  var s = PRO.settings || {}, m = s.match || {}, y = s.year || {}, g = PRO.giftsStarted || null;
  var html = '<h2 class="sec">Switches <span class="hint">Railway variables, as the server reads them now</span></h2><div class="card"><table class="tbl"><tbody>';
  html += '<tr><td>PRO_MONTHLY_PRICE</td><td>' + (s.monthlyPriceInvalid ? '<b>not a price from SAR 1 to SAR 100: ignored</b>' : s.monthlyPrice == null ? 'unset: the launch and regular prices decide' : '<b>SAR ' + esc(String(s.monthlyPrice)) + '</b> for 30 days, with no launch price beside it') + '</td></tr>';
  html += '<tr><td>PRO_MATCH_PASS</td><td>' + onOff(m.asked) + ': SAR ' + esc(String(m.price)) + ' for ' + esc(String((m.days || 0) * 24)) + ' hours' + (m.asked && !PRO.paymentsOpen ? ' (not sold until Pro is on sale)' : '') + '</td></tr>';
  html += '<tr><td>PRO_YEAR</td><td>' + onOff(y.asked) + ': SAR ' + esc(String(y.price)) + ' for ' + esc(String(y.days || 0)) + ' days, one payment, never renews' + (y.priceInvalid ? ' <b>(PRO_YEAR_PRICE is not a price from SAR 1 to SAR 100: ignored)</b>' : '') + (y.asked && !PRO.paymentsOpen ? ' (not sold until Pro is on sale)' : '') + '</td></tr>';
  html += '<tr><td>PRO_THREE_PLANS</td><td>' + onOff(s.threePlans) + ': /pro is the three-plan page, and the sheets name every plan on sale' + (s.threePlans && !PRO.paymentsOpen ? ' (only where Pro is on sale)' : '') + '</td></tr>';
  html += '<tr><td>PRO_AUTO_GIFT</td><td>' + onOff(s.autoGift) + ': the 7 days start by themselves for a verified email that never held Pro</td></tr>';
  html += '<tr><td>PRO_GIFT_MAILS</td><td>' + onOff(s.giftMails) + (s.giftMails ? '' : (s.autoGift ? '' : ' (needs PRO_AUTO_GIFT too)')) + ': the three emails about the 7 days. '
    + 'See one as it would go now: '
    + '<button type="button" class="gift-mail" data-kind="start">started</button> '
    + '<button type="button" class="gift-mail" data-kind="soon">ends soon</button> '
    + '<button type="button" class="gift-mail" data-kind="end">ended</button> '
    + '<button type="button" class="gift-mail" data-kind="end" data-offer="1">ended, with the price (only for a fan who ticked the box)</button></td></tr>';
  html += '<tr><td>PRO_POST_OFFERS</td><td>' + onOff(s.postOffers) + ': Pro versions and the account offer on Post it and share</td></tr>';
  html += '<tr><td>PRO_POST_OPEN</td><td>' + onOff(s.postOpen) + ': on Post it, the Pro row starts open with the fan\\'s own tifo playing as the vertical film (needs PRO_POST_OFFERS)</td></tr>';
  html += '<tr><td>PRO_GIFT_PAUSE</td><td>' + onOff(s.giftPause) + ': no new 7 days are given or offered; the ones running keep running to their end</td></tr>';
  html += '<tr><td>PRO_USE_LOG</td><td>' + onOff(s.useLog) + ': each export that carries Pro items is counted per account and item, for <a href="#members">Members</a> (counts only, never the design)</td></tr>';
  html += '<tr><td>PRO_RATINGS</td><td>' + onOff(s.ratings) + ': an account whose Pro has ended is asked once what it rates it</td></tr>';
  html += '<tr><td>PRO_RATINGS_SHOW</td><td>' + onOff(s.ratingsShow) + ': /pro and the home page show the average and the words you let through below</td></tr>';
  html += '</tbody></table></div>';
  html += '<p id="gift-mail-subject" class="note" role="status" aria-live="polite"></p>'
    + '<iframe id="gift-mail-frame" title="An email about the 7 days" sandbox="" hidden style="width:100%;height:760px;border:1px solid #8884;border-radius:8px;background:#f3f4f6"></iframe>';
  if (g){
    var a = g.auto || {}, o = g.accept || {};
    html += '<h2 class="sec">Gifts started <span class="hint">all time</span></h2><div class="card"><table class="tbl"><thead><tr><th>How it started</th><th>Started</th><th>Running now</th><th>Ended</th><th>Bought while it ran</th><th>Bought within ' + esc(String(g.afterDays)) + ' days of its end</th></tr></thead><tbody>';
    html += '<tr><td>By itself (automatic)</td><td>' + fmt(a.started || 0) + '</td><td>' + fmt(a.running || 0) + '</td><td>' + fmt(a.ended || 0) + '</td><td>' + fmt(a.boughtDuring || 0) + '</td><td>' + fmt(a.boughtAfter || 0) + (a.ended ? ' <span class="dim">' + pct(a.boughtAfter || 0, a.ended) + ' of ended</span>' : '') + '</td></tr>';
    html += '<tr><td>The old Accept button</td><td>' + fmt(o.started || 0) + '</td><td>' + fmt(o.running || 0) + '</td><td>' + fmt(o.ended || 0) + '</td><td>' + fmt(o.boughtDuring || 0) + '</td><td>' + fmt(o.boughtAfter || 0) + (o.ended ? ' <span class="dim">' + pct(o.boughtAfter || 0, o.ended) + ' of ended</span>' : '') + '</td></tr>';
    html += '</tbody></table></div><p class="note">Bought means a real, paid order that was not refunded. A fan who bought while the gift ran is counted there and not again after it.</p>';
  }
  html += ratingsHtml();
  html += '<h2 class="sec">Pro funnel <span class="hint">last ' + esc(String(currentDays)) + ' days</span></h2>';
  if (!PROFUNNEL) html += '<p class="note">Loading.</p>';
  else if (PROFUNNEL.error) html += '<p class="note">The Pro funnel could not be loaded (' + esc(String(PROFUNNEL.error)) + ').</p>';
  else {
    var F = PROFUNNEL, rows = F.places || [];
    html += '<div class="card"><table class="tbl"><thead><tr><th>Where the offer was seen</th><th>Saw a Pro offer</th><th>Pressed Get Pro</th><th>Saw the plan list</th><th>Chose: match pass / month / year</th><th>Paid: match pass</th><th>Paid: monthly</th><th>Paid: year</th></tr></thead><tbody>';
    for (var i = 0; i < rows.length; i++){
      var r = rows[i];
      html += '<tr><td>' + esc(PLACE_LABEL[r.place] || r.place) + '</td><td>' + fmt(r.saw) + '</td><td>' + fmt(r.pressed) + (r.saw ? ' <span class="dim">' + pct(r.pressed, r.saw) + '</span>' : '') + '</td><td>' + fmt(r.plans || 0) + '</td><td>' + fmt((r.pick || {}).match || 0) + ' / ' + fmt((r.pick || {}).monthly || 0) + ' / ' + fmt((r.pick || {}).year || 0) + '</td><td>' + fmt(r.match) + '</td><td>' + fmt(r.monthly) + '</td><td>' + fmt(r.year || 0) + '</td></tr>';
    }
    html += '<tr><td>Place not said</td><td class="dim">n/a</td><td class="dim">n/a</td><td class="dim">n/a</td><td class="dim">n/a</td><td>' + fmt((F.notSaid || {}).match || 0) + '</td><td>' + fmt((F.notSaid || {}).monthly || 0) + '</td><td>' + fmt((F.notSaid || {}).year || 0) + '</td></tr>';
    html += '<tr><td><b>All</b></td><td></td><td></td><td></td><td></td><td><b>' + fmt((F.paid || {}).match || 0) + '</b></td><td><b>' + fmt((F.paid || {}).monthly || 0) + '</b></td><td><b>' + fmt((F.paid || {}).year || 0) + '</b></td></tr>';
    var rb = (F.paid || {}).revenueBy || {};
    html += '<tr><td>Money kept (SAR)</td><td></td><td></td><td></td><td></td><td>' + esc(String(rb.match || 0)) + '</td><td>' + esc(String(rb.monthly || 0)) + '</td><td>' + esc(String(rb.year || 0)) + '</td></tr>';
    html += '</tbody></table></div>';
    var st = F.steps || {};
    html += '<div class="grid three">';
    html += stat(st.gift_welcome || 0, plural(st.gift_welcome || 0, 'session', 'sessions'), 'Saw the gift welcome', 'the 7 days started by themselves', 'Counted only for visitors who allowed counting.');
    html += stat(st.pro_preview_post || 0, plural(st.pro_preview_post || 0, 'session', 'sessions'), 'Previewed Pro on Post it', 'their own tifo as the vertical video', '');
    html += stat(st.signup_offer_post || 0, plural(st.signup_offer_post || 0, 'session', 'sessions'), 'Offered an account on Post it', (st.signup_post || 0) + ' made one from it', '');
    html += stat(st.gift_end_seen || 0, plural(st.gift_end_seen || 0, 'session', 'sessions'), 'Saw the gift-end card', (st.bought_after_gift || 0) + ' paid after their gift', '');
    html += stat(st.monthly_bought || 0, plural(st.monthly_bought || 0, 'session', 'sessions'), 'Came back from paying: monthly', '', '');
    html += stat(st.match_bought || 0, plural(st.match_bought || 0, 'session', 'sessions'), 'Came back from paying: match pass', '', '');
    html += stat(st.year_bought || 0, plural(st.year_bought || 0, 'session', 'sessions'), 'Came back from paying: year', '', '');
    html += '</div>';
    html += '<p class="note">Saw and pressed are sessions that allowed counting, so they read lower than what happened. Paid is every real order in the period that was not refunded (SAR ' + esc(String((F.paid || {}).revenue || 0)) + ' in all); an order names its place only when its buyer allowed counting.' + (F.counted ? '' : ' Event counting is not enabled on this server.') + '</p>';
  }
  return html;
}

/* ---- the launch: the price, the founders, their one email (server/src/proLaunch.ts) ----
   Before Pro is on sale: who would be a founder, and the email as it would
   go. After: how the emails went and who bought in time. "Send now" is the
   fallback for the job that sends them by itself; it is still once per
   account. Usernames are the only thing listed: never an address. */
var LAUNCH = null;
var LAUNCH_MSG = '';
var LAUNCH_SRC = { notify: 'pressed Tell me', price: 'answered the price question', both: 'answered the price question (which also put them on the tell-me list)' };
function riyadh(iso){
  if (!iso) return '';
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)) + ' Riyadh'; }
  catch(e){ return String(iso); }
}
function launchHtml(){
  if (!LAUNCH || LAUNCH.error) return '';
  var L = LAUNCH, p = L.price || {}, f = L.founders || { rows: [] }, w = L.window || {};
  var html = '<h2 class="sec">Launch and founders</h2>';
  html += '<p class="lede">' + (L.launchedAt
    ? 'Pro went on sale on ' + esc(riyadh(L.launchedAt)) + '.' + (w.bonusOn ? ' The founders offer ' + (L.ended ? 'ended' : 'ends') + ' on ' + esc(riyadh(L.deadline)) + '.' : '')
    : (L.public ? 'Pro is on sale: the launch is being recorded now.' : 'Not launched. The launch is recorded, and the founders emailed, the first time the server finds Pro on sale for real: PRO_PAYMENTS=on, a live Moyasar key and PRO_MODE=on. Nothing happens on a test key or in preview.')) + '</p>';
  html += '<p class="note"><b>Price now: SAR ' + esc(String(p.now)) + '</b> for 30 days. '
    + (p.launch ? 'That is the launch price; SAR ' + esc(String(p.regular)) + ' from ' + esc(riyadh(p.until)) + ', by itself.'
      : p.untilInvalid ? 'PRO_LAUNCH_PRICE_UNTIL is set but is not a date (use 2027-01-15), so there is no launch price.'
      : p.untilPassed ? 'The launch price ended on ' + esc(riyadh(p.until)) + '; PRO_LAUNCH_PRICE_UNTIL can be removed.'
      : 'No launch price: set PRO_LAUNCH_PRICE_UNTIL to the first day at SAR ' + esc(String(p.regular)) + ' (a Riyadh date like 2027-01-15) to sell at SAR ' + esc(String(p.launchPrice)) + ' until then.')
    + ' Auto-renew always renews at SAR ' + esc(String(p.regular)) + '. '
    + (p.display === 'strike' ? 'The regular price is shown crossed out, with discount licence no. ' + esc(String(p.licence)) + '.' : 'Shown in plain words, with no crossed-out price.') + '</p>';
  if (p.strikeRefused) html += '<div class="callout warn"><b>PRO_PRICE_DISPLAY=strike is set without a licence number.</b> The crossed-out price is not shown. It needs PRO_DISCOUNT_LICENCE (the Ministry of Commerce discount licence number), which the page then prints.</div>';
  if (!w.bonusOn) html += '<div class="callout warn"><b>The founders offer is switched off</b> (PRO_FOUNDERS_BONUS=off). Founders still get their one email saying Pro is open, with no offer in it, and nobody gets extra days. Remove the variable and the offer starts with the launch: ' + fmt(w.hours) + ' hours, ' + fmt(w.bonusDays) + ' extra days on a founder\\'s first purchase, once per account.</div>';
  else if (!L.launchedAt) html += '<p class="note">The founders offer starts by itself the moment Pro is on sale to everyone: ' + fmt(w.hours) + ' hours from then, ' + fmt(w.bonusDays) + ' extra days on a founder\\'s first purchase, once per account.</p>';
  if (!L.mailLive) html += '<div class="callout warn"><b>Email is not being delivered</b> (no mail key), so no founder email goes out. They wait; none is marked sent.</div>';
  html += '<div class="grid">';
  var answered = (f.price || 0) + (f.both || 0);
  html += stat(f.total || 0, plural(f.total || 0, 'account', 'accounts'), 'Founders',
    fmt(answered) + ' answered the price question, ' + fmt(f.notify || 0) + ' only pressed Tell me',
    'Accounts with a verified email that were on the tell-me list, or had answered the price question signed in, when Pro went on sale. Answering the question puts an account on the list, so nearly all founders come from the question, whatever they answered.');
  if (L.mail){
    html += stat(L.mail.sent, plural(L.mail.sent, 'email', 'emails'), 'Founders email sent', fmt(L.mail.waiting) + ' waiting', 'Handed to the mail service, once per founder.');
    html += stat(L.mail.failed + L.mail.unknown + L.mail.skipped, plural(L.mail.failed + L.mail.unknown + L.mail.skipped, 'founder', 'founders'), 'Not emailed', fmt(L.mail.failed) + ' failed, ' + fmt(L.mail.unknown) + ' not known, ' + fmt(L.mail.skipped) + ' skipped', '');
    html += stat(L.bought.inTime, plural(L.bought.inTime, 'founder', 'founders'), 'Bought with the offer', fmt(L.bought.refunded) + ' more bought and no longer hold it',
      'Founders whose first purchase got the extra days and is still paid. The smaller figure is founders whose bonus order was refunded or did not complete.');
  }
  html += '</div>';
  if (!L.launchedAt) html += '<p class="note">This is the list as it would be taken if Pro went on sale now: signed-in accounts with a verified email. Guests who answered signed out have no address and are not on it.</p>';
  if (L.mail && L.mail.unknown) html += '<div class="callout warn"><b>' + fmt(L.mail.unknown) + ' not known.</b> The server stopped between taking a founder and sending. It is not sent again, so that nobody gets it twice; write to them yourself if it matters.</div>';
  if ((f.rows || []).length){
    html += '<details><summary>The ' + fmt(f.rows.length) + ' founder' + (f.rows.length === 1 ? '' : 's') + '</summary><table class="tbl"><thead><tr><th>Who</th><th>How</th><th>Email</th><th>Bought in time</th></tr></thead><tbody>';
    for (var i = 0; i < f.rows.length; i++){
      var r = f.rows[i];
      html += '<tr><td>' + (r.username ? '@' + esc(r.username) : '<span class="dim">?</span>') + '</td><td>' + esc(LAUNCH_SRC[r.source] || r.source) + '</td><td>' + esc(r.mail) + '</td><td>' + (r.bought ? 'Yes' : '<span class="dim">no</span>') + '</td></tr>';
    }
    html += '</tbody></table></details>';
  }
  html += '<details id="launch-mail"><summary>The founders email, as it would go now</summary>'
    + '<p class="note"><b>Subject:</b> ' + esc((L.email && L.email.subject) || '') + '</p>'
    + '<iframe id="launch-frame" title="The founders email" sandbox="" style="width:100%;height:900px;border:1px solid var(--line2);border-radius:8px;background:#f3f4f6"></iframe></details>';
  if (L.launchedAt && L.mail && !L.ended && (L.mail.waiting || L.mail.failed)) {
    html += '<p class="note"><button type="button" id="launch-send">Send now</button> The server sends these by itself, a few a minute. This runs it now and tries the failed ones again. Nobody who has had the email gets it twice.</p>';
  }
  html += '<p id="launch-out" class="note" role="status" aria-live="polite">' + esc(LAUNCH_MSG) + '</p>';
  return html;
}
function wireLaunch(){
  wireRatings();
  /* The gift's emails, each as it would go out now, in a frame that can run nothing. */
  var gm = document.querySelectorAll('.gift-mail');
  for (var gi = 0; gi < gm.length; gi++) gm[gi].addEventListener('click', async function(e){
    var b = e.currentTarget, out = el('gift-mail-subject'), fr = el('gift-mail-frame');
    var r = await api('/api/admin/pro/gift/email?json=1&kind=' + encodeURIComponent(b.getAttribute('data-kind')) + (b.getAttribute('data-offer') ? '&offer=1' : ''));
    if (!r.ok || !r.data){ if (out) out.textContent = 'The email could not be loaded (' + r.status + ').'; return; }
    if (out) out.textContent = 'Subject: ' + (r.data.subject || '');
    if (fr){ fr.hidden = false; fr.srcdoc = r.data.html || ''; }
  });
  var frame = el('launch-frame');
  /* The email's own HTML, in a frame that can run nothing. */
  if (frame && LAUNCH && LAUNCH.email) frame.srcdoc = LAUNCH.email.html || '';
  var send = el('launch-send');
  if (send) send.addEventListener('click', async function(){
    if (send.getAttribute('data-sure') !== '1'){
      send.setAttribute('data-sure', '1');
      send.textContent = 'Sure? Send to the founders now';
      return;
    }
    send.disabled = true;
    var r = await post('/api/admin/pro/launch/send', {});
    var d = r.data || {};
    LAUNCH_MSG = r.ok
      ? fmt(d.sent || 0) + ' sent, ' + fmt(d.failed || 0) + ' failed, ' + fmt(d.skipped || 0) + ' skipped.' + (d.held === 'budget' ? ' The rest wait for the day\\'s email allowance.' : d.held === 'mail' ? ' Email is not being delivered.' : d.held === 'ended' ? ' The offer has ended: it is not sent any more.' : '')
      : 'Not sent (' + ((r.data && r.data.error) || ('HTTP ' + r.status)) + ').';
    proReload();
  });
}
`;
