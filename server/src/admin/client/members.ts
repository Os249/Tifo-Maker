/** Members: the accounts that hold Pro, giving it by hand, and looking one account up. */
export const MEMBERS = `
/* ---- members: everyone who holds Pro or has held it ----
   One row per account, from /api/admin/pro/members (every pass, the newest
   first). How it was got is the pass's source: bought (matched to its order
   by passId, for the price and the way it was paid), given by hand, or the
   7-day gift. "Revoke" ends every pass the account still holds; it never
   refunds (that is Pro, Payments). "Give Pro" is the same grant as the Pro
   tab's. Both are written to the Security tab's audit trail. Usernames only. */
var MEMBERS = null;
var LEADS = null;
var MEM_FILTER = 'now';
var MEM_MSG = '';
var MEM_GIVE = '';
var MEM_OPEN = {};
var MEM_KIND = { paid: 'Bought', hand: 'Given by hand', gift: '7-day gift' };
function memDay(iso){
  if (!iso) return '';
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)); }
  catch(e){ return String(iso).slice(0, 10); }
}
function memState(p, now){
  return p.revokedAt ? 'revoked' : Date.parse(p.endsAt) <= now ? 'ended' : Date.parse(p.startsAt) > now ? 'later' : 'on';
}
function memOrder(passId){
  var rows = (ORDERS && ORDERS.orders) || [];
  for (var i = 0; i < rows.length; i++) if (rows[i].passId === passId) return rows[i];
  return null;
}
/* How a pass was got, in words (HTML). */
function memHow(p){
  if (p.source === 'gift') return 'The free ' + fmt((MEMBERS && MEMBERS.giftDays) || 7) + '-day gift, started by them';
  if (p.source === 'admin') return 'Given by hand' + (p.givenBy ? ' by @' + esc(p.givenBy) : '');
  var o = memOrder(p.id);
  if (!o) return 'Bought';
  return 'Bought for SAR ' + esc(String(o.amount)) + (o.method ? ', ' + esc(ORDER_METHOD[o.method] || o.method) : '')
    + (o.kind === 'renewal' ? ', auto-renewal' : '') + (o.bonusDays ? ', founder: +' + fmt(o.bonusDays) + ' days' : '')
    + (o.test ? ' <b class="dim">TEST</b>' : '') + (o.status === 'refunded' ? ' <span class="dim">(refunded)</span>' : '');
}
/* The accounts: who holds Pro now (soonest to end first), then who used to. */
function memAccounts(){
  var now = Date.now(), by = {}, list = [];
  var rows = (MEMBERS && MEMBERS.passes) || [];
  for (var i = 0; i < rows.length; i++){
    var p = rows[i], key = p.username || ('?' + p.id);
    var m = by[key];
    if (!m){ m = by[key] = { username: p.username, passes: [], cur: null, until: 0, live: [], used: 0 }; list.push(m); }
    m.passes.push(p);
    var st = memState(p, now);
    if (st === 'on' || st === 'later'){
      m.live.push(p);
      m.until = Math.max(m.until, Date.parse(p.endsAt));
    }
    /* The pass that makes them Pro now: a month before the gift, then the one that ends last. */
    if (st === 'on' && (!m.cur || (m.cur.plan === 'gift' && p.plan !== 'gift') || (m.cur.plan === p.plan && Date.parse(p.endsAt) > Date.parse(m.cur.endsAt)))) m.cur = p;
  }
  for (var k = 0; k < list.length; k++){
    var a = list[k];
    a.kind = !a.cur ? 'past' : a.cur.source === 'payment' ? 'paid' : a.cur.source === 'admin' ? 'hand' : 'gift';
    a.used = a.cur ? a.cur.used : 0;
    a.last = a.passes[0];
  }
  list.sort(function(x, y){
    if (!!x.cur !== !!y.cur) return x.cur ? -1 : 1;
    if (x.cur) return x.until - y.until;
    return Date.parse(y.last.revokedAt || y.last.endsAt) - Date.parse(x.last.revokedAt || x.last.endsAt);
  });
  return list;
}
function memCounts(list){
  var c = { now: 0, paid: 0, hand: 0, gift: 0, past: 0, soon: 0 }, week = Date.now() + 7 * 86400000;
  for (var i = 0; i < list.length; i++){
    var m = list[i];
    c[m.kind]++;
    if (m.cur){ c.now++; if (m.until <= week) c.soon++; }
  }
  return c;
}
/* What Pro is used for (1 Dec 2026). Two counts per pass: the AI it took, by
   kind (the allowance counters, always kept), and the Pro items its exports
   carried (PRO_USE_LOG: kept only while that switch is on). */
var MEM_AI = { std: 'AI designs', polish: 'Polish', photo: 'Stadium photo reads', cutout: 'Smart cut-outs', critique: 'AI reviews', chat: 'AI chat messages' };
var MEM_AI_ORDER = ['std', 'polish', 'cutout', 'critique', 'chat', 'photo'];
var MEM_PERK = { vertical: 'Vertical 9:16 video', hd: 'Full HD video', poster: '4K poster', nomark: 'No mark', led: 'LED board words', ledfile: 'LED board file',
  flip: 'Two-phase card flip', font: 'Pro font', portrait: 'Portrait style', credit: 'Credit line', kit: 'Club kit in use', pack: 'Designer pack', proposal: 'Proposal sheet', reel: 'Reel video', other: 'Other Pro item' };
function memPerkKeys(){
  return (MEMBERS && MEMBERS.perkKeys) || ['vertical', 'hd', 'poster', 'nomark', 'led', 'ledfile', 'flip', 'font', 'portrait', 'credit', 'kit', 'pack', 'proposal', 'reel', 'other'];
}
/* The month ceiling Pro gives of one kind, for "4 of 70". */
function memCeiling(kind){
  var w = (MEMBERS && MEMBERS.limits && MEMBERS.limits[kind]) || [];
  for (var i = 0; i < w.length; i++) if (w[i].period === 'month') return w[i].limit;
  return 0;
}
/* One pass: what it used, in words (HTML). */
function memWhat(p){
  var parts = [], by = p.usedBy || {}, pk = p.perks || {};
  for (var i = 0; i < MEM_AI_ORDER.length; i++){
    var k = MEM_AI_ORDER[i], n = Number(by[k]) || 0;
    if (!n) continue;
    var cap = memCeiling(k);
    parts.push(esc(MEM_AI[k]) + ' <b>' + fmt(n) + '</b>' + (cap ? '<span class="dim"> of ' + fmt(cap) + '</span>' : ''));
  }
  var keys = memPerkKeys();
  for (var j = 0; j < keys.length; j++){
    var m = Number(pk[keys[j]]) || 0;
    if (m) parts.push(esc(MEM_PERK[keys[j]] || keys[j]) + ' <b>' + fmt(m) + '</b>');
  }
  if (!parts.length) return '<span class="dim">nothing yet</span>';
  return parts.join(' &middot; ');
}
/* Every pass on the list, summed by what was used: how many accounts, how many uses, the gift against bought or given. */
function memUseTable(){
  var rows = (MEMBERS && MEMBERS.passes) || [], acc = {}, all = {}, gifts = {}, paid = {};
  function add(label, user, n, gift){
    var r = acc[label] || (acc[label] = { label: label, n: 0, gift: {}, paid: {} });
    r.n += n;
    (gift ? r.gift : r.paid)[user] = 1;
  }
  for (var i = 0; i < rows.length; i++){
    var p = rows[i], user = p.username || ('?' + p.id), gift = p.plan === 'gift';
    all[user] = 1;
    (gift ? gifts : paid)[user] = 1;
    var by = p.usedBy || {}, pk = p.perks || {}, k;
    for (k in by) if (Number(by[k]) > 0) add(MEM_AI[k] || k, user, Number(by[k]), gift);
    for (k in pk) if (Number(pk[k]) > 0) add(MEM_PERK[k] || k, user, Number(pk[k]), gift);
  }
  var count = function(o){ var c = 0; for (var x in o) c++; return c; };
  var list = [];
  for (var l in acc) list.push(acc[l]);
  list.sort(function(a, b){ return (count(b.gift) + count(b.paid)) - (count(a.gift) + count(a.paid)) || b.n - a.n; });
  var html = '<h2 class="sec">What Pro is used for <span class="hint">every pass on this list</span></h2>';
  html += '<p class="note">Of ' + fmt(count(all)) + ' accounts that have held Pro (' + fmt(count(gifts)) + ' on the 7-day gift, ' + fmt(count(paid)) + ' bought or given): how many used each thing at least once, and how many times in all. '
    + 'The AI rows are always counted. The export rows (video, poster, no mark, fonts, styles, kit) are counted '
    + (MEMBERS && MEMBERS.useLog ? 'since PRO_USE_LOG was switched on: an export from before it is not here.' : '<b>only while PRO_USE_LOG is on, and it is off</b>: switch it on to see them.') + '</p>';
  if (!list.length) return html + '<p class="empty">Nobody has used anything Pro gives yet.</p>';
  html += '<div class="scroll"><table class="tbl" id="mem-use"><thead><tr><th>What</th><th>Accounts on the gift</th><th>Accounts that bought or were given</th><th>Uses in all</th></tr></thead><tbody>';
  for (var q = 0; q < list.length; q++){
    var r = list[q];
    html += '<tr><td>' + esc(r.label) + '</td><td>' + fmt(count(r.gift)) + ' <span class="dim">' + pct(count(r.gift), count(gifts)) + '</span></td><td>'
      + fmt(count(r.paid)) + ' <span class="dim">' + pct(count(r.paid), count(paid)) + '</span></td><td>' + fmt(r.n) + '</td></tr>';
  }
  return html + '</tbody></table></div>';
}
/* How close accounts get to their limits, on Free and on Pro: how many used a kind at all, and how many reached a
   quarter, half, three quarters and all of it in their best day, week or month (pro.ts limitReach). */
function memReachTable(){
  var rows = (MEMBERS && MEMBERS.reach) || [];
  var html = '<h2 class="sec">How close accounts get to their limits <span class="hint">last ' + fmt((MEMBERS && MEMBERS.reachDays) || 30) + ' days</span></h2>';
  html += '<p class="note">For each limit: the accounts that used that kind at all, and how many of them reached 25%, 50%, 75% and all of it in their best day, week or month. '
    + 'A limit almost nobody reaches does not sell Pro; one that most reach on the first day sends people away. Measured against the limit as it is today, also for days before it last changed. '
    + 'A Pro pass\\'s own month is in the list below, per account.</p>';
  var any = false, PER = { day: 'a day', week: 'a week', month: 'a month' };
  var body = '';
  for (var i = 0; i < rows.length; i++){
    var r = rows[i];
    if (!r.accounts) continue;
    any = true;
    body += '<tr><td>' + (r.plan === 'pro' ? 'Pro' : 'Free') + '</td><td>' + esc(MEM_AI[r.kind] || r.kind) + '</td><td>' + fmt(r.limit) + ' ' + PER[r.period] + '</td><td>' + fmt(r.accounts) + '</td>';
    for (var j = 0; j < 4; j++) body += '<td>' + fmt(r.reached[j]) + ' <span class="dim">' + pct(r.reached[j], r.accounts) + '</span></td>';
    body += '</tr>';
  }
  if (!any) return html + '<p class="empty">No AI allowance has been used in this time.</p>';
  return html + '<div class="scroll"><table class="tbl" id="mem-reach"><thead><tr><th>Plan</th><th>What</th><th>Limit</th><th>Accounts that used it</th><th>Reached 25%</th><th>50%</th><th>75%</th><th>All of it</th></tr></thead><tbody>' + body + '</tbody></table></div>';
}
function memPassesHtml(m){
  var now = Date.now();
  var html = '<table class="tbl"><thead><tr><th>Pass</th><th>How</th><th>From</th><th>Until</th><th>What it used</th><th>Last Pro export</th><th>Now</th></tr></thead><tbody>';
  for (var i = 0; i < m.passes.length; i++){
    var p = m.passes[i], st = memState(p, now);
    html += '<tr><td>' + esc(PRO_PLAN_LABEL[p.plan] || p.plan) + '</td><td>' + memHow(p) + '</td><td>' + esc(memDay(p.startsAt)) + '</td><td>' + esc(memDay(p.endsAt)) + '</td><td style="white-space:normal">'
      + memWhat(p) + '</td><td>' + (p.perkLast ? esc(memDay(p.perkLast)) : '<span class="dim">none counted</span>') + '</td><td>'
      + (st === 'on' ? '<b>running</b>' : st === 'later' ? 'starts ' + esc(memDay(p.startsAt)) : st === 'revoked' ? '<span class="dim">ended by hand or refund, ' + esc(memDay(p.revokedAt)) + '</span>' : '<span class="dim">ran out</span>') + '</td></tr>';
  }
  return html + '</tbody></table>';
}
function membersTab(){
  var html = '<h2 class="sec">Pro members</h2>';
  if (!MEMBERS || MEMBERS.error){
    return html + '<div class="callout bad"><b>Could not load the members.</b> HTTP ' + esc(String((MEMBERS && MEMBERS.error) || '?')) + '</div>';
  }
  var list = memAccounts(), c = memCounts(list), now = Date.now();
  html += '<p class="lede">Everyone who holds Pro now, how they got it, and when it ends. Dates are Riyadh dates. Accounts are listed by username only.</p>';
  html += '<div class="grid">';
  html += kpi('Members now', c.now, fmt(c.soon) + ' end within 7 days', true);
  html += kpi('Bought', c.paid, 'paid through Moyasar', true);
  html += kpi('Given by hand', c.hand, 'by you, from here', true);
  html += kpi('On the 7-day gift', c.gift, 'free, started by the fan', true);
  html += '</div>';

  html += '<h2 class="sec">Give Pro to an account</h2>';
  html += '<p class="note"><label>Username <input id="mem-g-user" type="text" autocomplete="off" spellcheck="false" maxlength="32" value="' + esc(MEM_GIVE) + '"></label> '
        + '<label>Days <input id="mem-g-days" type="number" min="1" max="400" step="1" placeholder="30" style="width:110px"></label> '
        + '<button id="mem-grant" type="button" class="primary">Give Pro</button></p>';
  html += '<p class="note">Any account, free of charge: a prize, a supporters group, a thank-you. 30 days unless you type other days (1 to 400). The days count from today, also for someone who already has Pro: 30 days given to a member with 10 left makes it 30, not 40.</p>';
  html += '<p id="mem-out" class="note" role="status" aria-live="polite">' + MEM_MSG + '</p>';

  html += memUseTable();
  html += memReachTable();

  html += '<h2 class="sec">The members</h2>';
  var F = [['now', 'Members now', c.now], ['paid', 'Bought', c.paid], ['hand', 'Given by hand', c.hand], ['gift', '7-day gift', c.gift], ['past', 'Used to be', c.past]];
  html += '<p class="note" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">';
  for (var f = 0; f < F.length; f++){
    html += '<button type="button" class="tab mem-filter" data-mem="' + F[f][0] + '" aria-current="' + (MEM_FILTER === F[f][0]) + '">' + F[f][1] + '<span class="pill">' + fmt(F[f][2]) + '</span></button>';
  }
  html += ' <label>Find <input id="mem-q" type="search" autocomplete="off" spellcheck="false" maxlength="32" placeholder="username"></label></p>';

  var shown = [];
  for (var i = 0; i < list.length; i++){
    var m = list[i];
    if (MEM_FILTER === 'now' ? !!m.cur : m.kind === MEM_FILTER) shown.push(m);
  }
  if (!shown.length){
    html += '<p class="empty">' + (MEM_FILTER === 'past' ? 'Nobody has had Pro and lost it.' : 'Nobody here yet.') + '</p>';
  } else {
    var past = MEM_FILTER === 'past';
    html += '<div class="scroll"><table class="tbl" id="mem-table" style="min-width:820px;white-space:nowrap"><thead><tr><th>Who</th><th>How they got it</th>'
      + (past ? '<th>Had it until</th><th>Why it ended</th>' : '<th>Since</th><th>Until</th><th>Left</th><th>Pro used</th>') + '<th></th></tr></thead><tbody>';
    for (var j = 0; j < shown.length; j++){
      var a = shown[j], name = a.username || '';
      var who = (a.username ? '@' + esc(a.username) : '<span class="dim">account renamed or deleted</span>');
      var more = '<button type="button" class="mem-more" data-user="' + esc(name) + '">' + (MEM_OPEN[name] ? 'Hide passes' : 'Passes (' + fmt(a.passes.length) + ')') + '</button>';
      var give = a.username ? ' <button type="button" class="mem-give" data-user="' + esc(name) + '">' + (past ? 'Give Pro' : 'Give days') + '</button>' : '';
      html += '<tr data-user="' + esc(name.toLowerCase()) + '"><td>' + who + '</td>';
      if (past){
        var l = a.last;
        html += '<td>' + memHow(l) + '</td><td>' + esc(memDay(l.revokedAt || l.endsAt)) + '</td><td>'
          + (l.revokedAt ? (memOrder(l.id) && memOrder(l.id).status === 'refunded' ? 'Refunded' : 'Ended by hand') : 'Ran out') + '</td><td>' + more + give + '</td></tr>';
      } else {
        var days = Math.max(0, Math.ceil((a.until - now) / 86400000));
        var ids = [];
        for (var q = 0; q < a.live.length; q++) ids.push(a.live[q].id);
        html += '<td>' + memHow(a.cur) + (a.live.length > 1 ? '<br><span class="dim">' + fmt(a.live.length) + ' passes running or waiting</span>' : '') + '</td><td>' + esc(memDay(a.cur.startsAt)) + '</td><td>' + esc(memDay(new Date(a.until).toISOString())) + '</td><td>'
          + (days <= 7 ? '<b class="warn">' + fmt(days) + (days === 1 ? ' day' : ' days') + '</b>' : fmt(days) + ' days') + '</td><td>'
          + '<span class="mem-what" style="white-space:normal">' + memWhat(a.cur) + '</span></td><td>' + more + give
          + ' <button type="button" class="mem-revoke" data-user="' + esc(name) + '" data-passes="' + esc(ids.join(',')) + '" data-paid="' + (a.kind === 'paid' ? '1' : '0') + '">Revoke</button></td></tr>';
      }
      if (MEM_OPEN[name]) html += '<tr data-user="' + esc(name.toLowerCase()) + '"><td colspan="' + (past ? 5 : 7) + '">' + memPassesHtml(a) + '</td></tr>';
    }
    html += '</tbody></table></div>';
  }
  html += '<p class="note">"Revoke" ends Pro for that account now: every pass it still holds. It does not give any money back. To refund someone who bought, use Refund on <a href="#orders">Orders and refunds</a>: that returns the money and ends the pass in one step. "Pro used" is what the pass that makes them Pro now has used: the AI it took, by kind, against Pro\\'s ceiling for its month, then the Pro items its exports carried (counted while PRO_USE_LOG is on). "Passes" shows the same for every pass the account has held.</p>';
  if ((MEMBERS.passes || []).length >= (MEMBERS.max || 0)) html += '<p class="note">Showing the newest ' + fmt(MEMBERS.max) + ' passes.</p>';
  html += lookupHtml();
  return html;
}
function wireMembers(){
  var out = el('mem-out');
  var filters = document.querySelectorAll('.mem-filter');
  for (var i = 0; i < filters.length; i++){
    filters[i].addEventListener('click', function(e){ MEM_FILTER = e.currentTarget.getAttribute('data-mem'); MEM_MSG = ''; paintSection(); });
  }
  var find = el('mem-q');
  if (find) find.addEventListener('input', function(){
    var want = (find.value || '').trim().replace(/^@/, '').toLowerCase();
    var rows = document.querySelectorAll('#mem-table tbody tr[data-user]');
    for (var r = 0; r < rows.length; r++) rows[r].hidden = !!want && rows[r].getAttribute('data-user').indexOf(want) < 0;
  });
  var mores = document.querySelectorAll('.mem-more');
  for (var m = 0; m < mores.length; m++){
    mores[m].addEventListener('click', function(e){ var u = e.currentTarget.getAttribute('data-user'); MEM_OPEN[u] = !MEM_OPEN[u]; paintSection(); });
  }
  var gives = document.querySelectorAll('.mem-give');
  for (var g = 0; g < gives.length; g++){
    gives[g].addEventListener('click', function(e){
      var box = el('mem-g-user');
      box.value = e.currentTarget.getAttribute('data-user');
      box.scrollIntoView({ block: 'center' });
      el('mem-g-days').focus();
    });
  }
  var grant = el('mem-grant');
  if (grant) grant.addEventListener('click', async function(){
    var user = (el('mem-g-user').value || '').trim().replace(/^@/, '');
    var days = (el('mem-g-days').value || '').trim();
    if (!user){ out.textContent = 'Type a username first.'; return; }
    grant.disabled = true;
    out.textContent = 'Giving...';
    var body = { username: user, plan: 'monthly' };
    if (days) body.days = Number(days);
    var r = await post('/api/admin/pro/grant', body);
    grant.disabled = false;
    if (r.ok && r.data && r.data.ok){
      MEM_GIVE = '';
      MEM_MSG = '<b>Given.</b> @' + esc(user) + ' has Pro until ' + esc(memDay(r.data.pass.endsAt)) + '.';
      proReload();
      return;
    }
    MEM_GIVE = user;
    out.innerHTML = '<b class="warn">Not given.</b> ' + esc(r.status === 404 ? 'There is no account called @' + user + '.' : ((r.data && r.data.error) || ('HTTP ' + r.status)));
  });
  var revokes = document.querySelectorAll('.mem-revoke');
  for (var v = 0; v < revokes.length; v++){
    revokes[v].addEventListener('click', async function(e){
      var b = e.currentTarget, user = b.getAttribute('data-user');
      /* Two presses: the first asks, the second ends it. */
      if (b.getAttribute('data-sure') !== '1'){
        b.setAttribute('data-sure', '1');
        b.textContent = 'Sure? End Pro for @' + user;
        return;
      }
      b.disabled = true;
      b.textContent = 'Ending...';
      var ids = (b.getAttribute('data-passes') || '').split(','), failed = 0;
      for (var n = 0; n < ids.length; n++){
        if (!ids[n]) continue;
        var r = await post('/api/admin/pro/revoke', { passId: ids[n] });
        /* 404: that pass has ended since the list was loaded, which is what was wanted. */
        if (!r.ok && r.status !== 404) failed++;
      }
      MEM_MSG = failed
        ? '<b class="warn">Not all of it ended.</b> ' + fmt(failed) + ' pass' + (failed === 1 ? '' : 'es') + ' of @' + esc(user) + ' could not be revoked. Try again.'
        : '<b>Ended.</b> @' + esc(user) + ' is on the free plan now.' + (b.getAttribute('data-paid') === '1' ? ' Nothing was refunded: if the money should go back too, refund the order under Pro, Payments.' : '');
      proReload();
    });
  }
}

/* ---- one account: its plan, its gift, every pass (bottom of Members) ---- */
function lookupHtml(){
  var html = '<h2 class="sec">Look up one account</h2>';
  html += '<p class="note"><label>Username <input id="pro-user" type="text" autocomplete="off" spellcheck="false" maxlength="32" value="' + esc(PRO_LOOKUP || '') + '"></label> '
        + '<button id="pro-find" type="button">Look up</button></p>';
  var a = PRO && PRO.account;
  if (a){
    html += '<table class="tbl"><tbody>'
      + '<tr><th>Account</th><td>@' + esc(a.username) + (a.emailVerified ? '' : ' <b class="warn">(email not verified)</b>') + '</td></tr>'
      + '<tr><th>Pro on for them</th><td>' + (a.live ? 'yes' : 'no (PRO_MODE)') + '</td></tr>'
      + '<tr><th>Plan now</th><td>' + esc(a.plan === 'free' ? 'Free' : (PRO_PLAN_LABEL[a.plan] || a.plan)) + '</td></tr>'
      + '<tr><th>Gift</th><td>' + (a.gift
          ? (a.gift.acceptedAt ? 'started ' + esc(riyadh(a.gift.acceptedAt))
            : 'eligible since ' + esc(riyadh(a.gift.offeredAt)) + ', not started' + (a.gift.seenAt ? '; shown the offer ' + esc(riyadh(a.gift.seenAt)) : '; not recorded as shown'))
          : 'not eligible, or has not opened the site since Pro was on') + '</td></tr>'
      + '</tbody></table>';
    if (a.passes && a.passes.length){
      html += '<table class="tbl"><thead><tr><th>Pass</th><th>How</th><th>From</th><th>Until</th><th></th></tr></thead><tbody>';
      for (var i = 0; i < a.passes.length; i++){
        var p = a.passes[i];
        var over = p.revokedAt || Date.parse(p.endsAt) <= Date.now();
        html += '<tr><td>' + esc(PRO_PLAN_LABEL[p.plan] || p.plan) + '</td><td>' + esc(p.source) + '</td><td>' + esc(riyadh(p.startsAt)) + '</td><td>' + esc(riyadh(p.endsAt)) + '</td><td>'
          + (p.revokedAt ? 'revoked' : over ? 'ended' : '<button type="button" class="pro-revoke" data-pass="' + esc(p.id) + '">Revoke</button>') + '</td></tr>';
      }
      html += '</tbody></table>';
    }
  } else if (PRO_LOOKUP){
    html += '<p class="note">No account called @' + esc(PRO_LOOKUP) + '.</p>';
  }
  html += '<p id="pro-out" class="note" role="status" aria-live="polite"></p>';
  return html;
}
async function proReload(){
  var both = await Promise.all([
    api('/api/admin/pro' + (PRO_LOOKUP ? '?username=' + encodeURIComponent(PRO_LOOKUP) : '')),
    api('/api/admin/pro/prices'),
    api('/api/admin/pro/orders'),
    api('/api/admin/pro/subscriptions'),
    api('/api/admin/pro/refund-requests'),
    api('/api/admin/pro/launch'),
    api('/api/admin/pro/members')
  ]);
  /* A grant, a revoke or a refund changes who is a member: the Members tab and its count follow. */
  MEMBERS = both[6].ok && both[6].data ? both[6].data : { error: both[6].status };
  LAUNCH = both[5].ok && both[5].data ? both[5].data : { error: both[5].status };
  REQS = both[4].ok && both[4].data ? both[4].data : { error: both[4].status };
  SUBS = both[3].ok && both[3].data ? both[3].data : { error: both[3].status };
  PRO = both[0].ok && both[0].data ? both[0].data : { error: both[0].status };
  PRICES = both[1].ok && both[1].data ? both[1].data : { error: both[1].status };
  ORDERS = both[2].ok && both[2].data ? both[2].data : { error: both[2].status };
  renderTabs();
  paintSection();
  loadProFunnel();
  loadRatings();
}
function wireLookup(){
  var find = el('pro-find');
  if (find) find.addEventListener('click', function(){ PRO_LOOKUP = (el('pro-user').value || '').trim().replace(/^@/, ''); proReload(); });
  var btns = document.querySelectorAll('.pro-revoke');
  for (var i = 0; i < btns.length; i++){
    btns[i].addEventListener('click', async function(e){
      var b = e.currentTarget;
      b.disabled = true;
      var r = await post('/api/admin/pro/revoke', { passId: b.getAttribute('data-pass') });
      if (!r.ok){ b.disabled = false; el('pro-out').innerHTML = '<b class="warn">Refused.</b> ' + esc((r.data && r.data.error) || ('HTTP ' + r.status)); return; }
      proReload();
    });
  }
}
`;
