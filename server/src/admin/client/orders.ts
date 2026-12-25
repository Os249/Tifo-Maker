/** Orders and refunds: payments, refund requests and renewals. */
export const ORDERS = `
/* ---- buying Pro (payments v1): the switches, the orders, refunds ----
   server/src/payments.ts and payRoutes.ts. A refund goes back to the way the
   fan paid, through Moyasar, and ends the pass bought with it. */
var ORDERS = null;
/* What the last refund said, kept across the repaint that follows it. */
var ORDER_MSG = '';
var ORDER_STATUS = {
  pending: ['Not paid yet', 'dim'], paid: ['Paid', ''], refunded: ['Refunded', 'dim'],
  failed: ['Did not go through', 'dim'], expired: ['Page closed unpaid', 'dim'], review: ['Needs a look', 'warn']
};
var ORDER_METHOD = { applepay: 'Apple Pay', creditcard: 'Card / mada', stcpay: 'STC Pay', samsungpay: 'Samsung Pay', googlepay: 'Google Pay' };
function ordersHtml(){
  var html = '<h2 class="sec">Payments</h2>';
  if (!ORDERS || ORDERS.error){
    if (ORDERS && ORDERS.error === 404) return html + '<p class="note">This server has no order store.</p>';
    return html + '<div class="callout bad"><b>Could not load the orders.</b> HTTP ' + esc(String((ORDERS && ORDERS.error) || '?')) + '</div>';
  }
  var st = ORDERS.status || {}, n = ORDERS.stats || {};
  if (!st.on){
    html += '<div class="callout"><b>Payments are off.</b> Nobody sees a price or a buy button. They turn on with PRO_PAYMENTS=on and MOYASAR_SECRET_KEY (from Moyasar\\'s dashboard) in Railway\\'s variables.'
      + (st.switch && !st.keySet ? ' PRO_PAYMENTS is on, but there is no key.' : '')
      + (st.keySet && !st.key ? ' The key set is not a secret key (it should start sk_test_ or sk_live_).' : '')
      + '</div>';
  } else {
    html += '<p class="lede">' + (st.key === 'test'
      ? 'On, with TEST keys: only the accounts in PRO_PREVIEW_USERS can buy, with Moyasar\\'s test cards. No real money moves.'
      : st.public ? 'On, with LIVE keys, for everyone: real money.' : 'On, with LIVE keys, for the accounts Pro is on for (PRO_MODE): real money.') + '</p>';
    html += '<p class="note">How it is set up: ' + esc(
      (st.checkout === 'form' ? 'the payment form on /pro (' + (st.methods || []).join(', ') + ')' : 'the hosted invoice page')
      + '; ' + (st.verify === 'webhook' ? 'NO secret key on the server: Pro is given from the webhook alone, and refunds are made in the Moyasar dashboard' : 'every payment is read back from Moyasar with the secret key')
      + (st.proxy ? '; calls to Moyasar go through the fixed-IP proxy' : '')
      + '; auto-renew is ' + (st.autoRenew ? 'ON' + (st.autoRenewMada ? ' (mada included)' : ' (mada excluded)') : 'off')
      + '; refund requests ' + (st.autoRefund ? 'are refunded AUTOMATICALLY when in time and unused (PRO_AUTO_REFUND)' : 'wait for you') + '.') + '</p>';
    if (st.autoRefundAsked && !st.autoRefund) html += '<div class="callout warn"><b>PRO_AUTO_REFUND=on is set but not in use.</b> Refunding from here needs the secret key (not MOYASAR_VERIFY=webhook). Requests wait for you.</div>';
    if (st.formRefused) html += '<div class="callout warn"><b>PRO_CHECKOUT=form is set but not in use.</b> MOYASAR_PUBLISHABLE_KEY is missing, or is a test key beside a live secret key (or the reverse). Get Pro still goes to the hosted page.</div>';
    if (st.autoRenewAsked && !st.autoRenew) html += '<div class="callout warn"><b>PRO_AUTORENEW=on is set but not in use.</b> It needs the payment form (PRO_CHECKOUT=form with a matching publishable key) and the secret key.</div>';
    if (st.checkout === 'form' && (st.methods || []).indexOf('applepay') < 0 && !st.applePayFile) html += '<p class="note">Apple Pay is not offered: add it to MOYASAR_METHODS and set APPLE_PAY_DOMAIN_ASSOCIATION once the domain is registered with Moyasar.</p>';
    if (ORDERS.verification) html += '<div class="callout"><b>Moyasar\\'s webhook code: ' + esc(ORDERS.verification.code) + '</b>. Type it in Moyasar\\'s dashboard (Settings, Webhooks, Verify Webhook) within 30 minutes of ' + esc(String(ORDERS.verification.at).slice(11, 16)) + ' UTC.</div>';
    if (!st.webhook) html += '<div class="callout warn"><b>No webhook secret.</b> Payments still arrive through the fan\\'s return and the invoice\\'s callback, but a refund made in Moyasar\\'s dashboard is only noticed when someone opens that order. Set MOYASAR_WEBHOOK_SECRET to the secret you type in Moyasar\\'s webhook settings, pointing at /api/pro/pay/webhook.</div>';
  }
  if (n.review) html += '<div class="callout bad"><b>' + fmt(n.review) + ' order' + (n.review === 1 ? '' : 's') + ' need' + (n.review === 1 ? 's' : '') + ' a look.</b> Paid at an amount that does not match: nobody got Pro for ' + (n.review === 1 ? 'it' : 'them') + '. Check in Moyasar\\'s dashboard, then refund or give Pro by hand.</div>';
  html += '<div class="grid">';
  html += stat(n.paid || 0, plural(n.paid || 0, 'order', 'orders'), 'Paid and kept', 'real money, all time', 'Real-money orders that are paid now. An order that was paid and then refunded is under Refunded, not here.');
  html += stat('SAR ' + fmt((n.revenue || 0) / 100), '', 'Kept', 'those orders added up, before Moyasar fees', 'Refunded orders are already left out.');
  html += stat(n.refunded || 0, plural(n.refunded || 0, 'order', 'orders'), 'Refunded', 'real money, sent back in full', 'The promise on /legal is a refund within ' + fmt(ORDERS.refundDays || 7) + ' days of paying, with Pro unused. A refund you chose to make later counts here too.');
  html += stat(n.test || 0, plural(n.test || 0, 'order', 'orders'), 'Test orders', 'test keys, no money moved, any status', '');
  html += '</div>';
  html += requestsHtml();
  var rows = ORDERS.orders || [];
  if (!rows.length) return html + '<p class="empty">No orders yet.</p>';
  html += '<table class="tbl"><thead><tr><th>When (UTC)</th><th>Who</th><th>Plan</th><th>Amount</th><th>Status</th><th>How</th><th>Pro used</th><th></th></tr></thead><tbody>';
  for (var i = 0; i < rows.length; i++){
    var o = rows[i], lab = ORDER_STATUS[o.status] || [o.status, ''];
    var act = '';
    if (o.status === 'paid'){
      act = '<button type="button" class="order-refund" data-order="' + esc(o.id) + '" data-late="' + (o.refundable ? '0' : '1') + '" data-amount="' + esc(String(o.amount)) + '">'
        + (o.refundable ? 'Refund' : 'Refund anyway') + '</button>';
    }
    html += '<tr><td>' + esc(String(o.createdAt || '').slice(0, 16).replace('T', ' ')) + (o.test ? ' <b class="dim">TEST</b>' : '') + '</td><td>'
      + (o.username ? '@' + esc(o.username) : '<span class="dim">account deleted</span>') + '</td><td>' + esc(o.product === 'year' ? 'Year' : o.product === 'match' ? 'Match pass' : 'Month') + ' <span class="dim">' + esc(String(o.days || '')) + ' days' + (o.src ? ', from ' + esc(PLACE_LABEL[o.src] || o.src) : '') + '</span></td><td>SAR ' + esc(String(o.amount))
      + (o.refunded ? ' <span class="dim">(' + esc(String(o.refunded)) + ' back)</span>' : '') + '</td><td>'
      + (lab[1] ? '<span class="' + lab[1] + '">' + esc(lab[0]) + '</span>' : esc(lab[0]))
      + (o.told === true ? '<br><span class="dim">fan emailed</span>' : o.told === false ? '<br><span class="warn">fan not emailed yet</span>' : '')
      + (o.note ? '<br><span class="dim">' + esc(o.note) + '</span>' : '') + '</td><td>' + esc(ORDER_METHOD[o.method] || o.method || '')
      + (o.kind === 'renewal' ? ' <span class="dim">renewal</span>' : o.keep ? ' <span class="dim">asked to renew</span>' : '') + '</td><td>'
      + (o.used == null ? '<span class="dim">no pass</span>' : o.used ? '<b>' + fmt(o.used) + ' uses</b>' : 'not yet') + '</td><td>' + act + '</td></tr>';
  }
  html += '</tbody></table>';
  html += '<p class="note">"Pro used" counts the AI designs, Polishes and cut-outs taken on the pass bought. Exports with Pro items are not counted, so ask if unsure. A refund within ' + fmt(ORDERS.refundDays || 7) + ' days of paying is the promise on /legal; "Refund anyway" is for later ones you choose to make.</p>';
  html += '<p id="order-out" class="note" role="status" aria-live="polite">' + esc(ORDER_MSG) + '</p>';
  return html;
}
function wireOrders(){
  var btns = document.querySelectorAll('.order-refund');
  for (var i = 0; i < btns.length; i++){
    btns[i].addEventListener('click', async function(e){
      var b = e.currentTarget;
      /* Two presses: the first asks, the second refunds. */
      if (b.getAttribute('data-sure') !== '1'){
        b.setAttribute('data-sure', '1');
        b.textContent = 'Sure? Refund SAR ' + b.getAttribute('data-amount');
        return;
      }
      b.disabled = true;
      b.textContent = 'Refunding...';
      var r = await post('/api/admin/pro/refund', { orderId: b.getAttribute('data-order'), late: b.getAttribute('data-late') === '1' });
      if (r.ok){ ORDER_MSG = 'Refunded. The money goes back the way it was paid, the pass has ended, and the fan has been emailed.'; proReload(); return; }
      ORDER_MSG = '';
      b.disabled = false;
      b.removeAttribute('data-sure');
      b.textContent = 'Refund';
      el('order-out').innerHTML = '<b class="warn">Not refunded.</b> ' + esc((r.data && (r.data.reason || r.data.error)) || ('HTTP ' + r.status))
        + (r.data && r.data.reason === 'dashboard' ? ': this server has no secret key (MOYASAR_VERIFY=webhook). Refund it in the Moyasar dashboard; the webhook then ends the pass here.' : '')
        + (r.data && r.data.reason === 'failed' ? ': Moyasar refused it. Try once more, or refund from Moyasar\\'s dashboard (this page notices it).' : '');
    });
  }
}

/* ---- refund requests: what fans asked for from their account page ----
   server/src/payments.ts requestRefund and decideRequest. Approve refunds the
   order through Moyasar (the pass ends and the fan is emailed); Decline needs
   a reason, which is emailed to the fan. What a fan wrote goes through esc(). */
var REQS = null;
var REQ_MSG = '';
function requestsHtml(){
  if (!REQS || REQS.error) return '';
  var rows = REQS.requests || [];
  var open = rows.filter(function(x){ return x.status === 'pending'; });
  if (!rows.length) return '';
  var html = '<h2 class="sec">Refund requests</h2>';
  html += '<p class="lede">' + (open.length
    ? fmt(open.length) + ' waiting for you. The fan was told to expect an answer within 3 working days.'
    : 'None waiting.') + (REQS.auto ? ' PRO_AUTO_REFUND is on: a request in time, with Pro unused, from an account never refunded before, is refunded without you.' : '') + '</p>';
  html += '<table class="tbl"><thead><tr><th>Asked (UTC)</th><th>Who</th><th>Order</th><th>Pro</th><th>They wrote</th><th></th></tr></thead><tbody>';
  for (var i = 0; i < rows.length; i++){
    var q = rows[i], o = q.order || {};
    var usedNow = q.usedNow == null ? q.usedThen : q.usedNow;
    var used = usedNow ? '<b>used</b> <span class="dim">(' + fmt(usedNow) + ' use' + (usedNow === 1 ? '' : 's') + (q.usedNow != null && q.usedNow !== q.usedThen ? ', ' + fmt(q.usedThen) + ' when asked' : '') + ')</span>' : 'not used';
    var act;
    if (q.status === 'pending'){
      act = '<button type="button" class="req-approve" data-req="' + esc(q.id) + '" data-amount="' + esc(String(o.amount)) + '">Approve</button> '
        + '<button type="button" class="req-decline" data-req="' + esc(q.id) + '">Decline</button>';
    } else {
      act = q.status === 'approved' ? '<span class="dim">Approved' + (q.auto ? ' automatically' : '') + ' ' + esc(String(q.answeredAt || '').slice(0, 10)) + '</span>'
        : '<span class="dim">Declined ' + esc(String(q.answeredAt || '').slice(0, 10)) + ': ' + esc(q.declineReason || '') + '</span>';
    }
    html += '<tr><td>' + esc(String(q.askedAt || '').slice(0, 16).replace('T', ' ')) + (o.test ? ' <b class="dim">TEST</b>' : '') + '</td><td>'
      + (q.username ? '@' + esc(q.username) : '<span class="dim">account deleted</span>') + '</td><td>SAR ' + esc(String(o.amount == null ? '?' : o.amount))
      + '<br><span class="dim">paid ' + esc(String(o.paidAt || '').slice(0, 10)) + (o.daysSincePaid == null ? '' : ', ' + fmt(o.daysSincePaid) + ' day' + (o.daysSincePaid === 1 ? '' : 's') + ' ago')
      + (o.inTime ? ', asked in time' : ', asked LATE') + '</span></td><td>' + used + '</td><td>' + (q.note ? esc(q.note) : '<span class="dim">nothing</span>') + '</td><td>' + act + '</td></tr>';
  }
  html += '</tbody></table>';
  html += '<p class="note">"Not used" means nothing was counted against the allowances of the pass this order bought (AI designs, Polishes, cut-outs, stadium photos, reviews, chat). It cannot see exports made with Pro items (the film, the poster, the pack), fonts, styles or kits, so ask if unsure. Approve refunds the whole order; the pass ends and the fan gets the refund email. Decline emails the fan your reason.</p>';
  html += '<p id="req-out" class="note" role="status" aria-live="polite">' + esc(REQ_MSG) + '</p>';
  return html;
}
function wireRequests(){
  var ok = document.querySelectorAll('.req-approve');
  for (var i = 0; i < ok.length; i++){
    ok[i].addEventListener('click', async function(e){
      var b = e.currentTarget;
      /* Two presses, like Refund: the first asks, the second moves the money. */
      if (b.getAttribute('data-sure') !== '1'){
        b.setAttribute('data-sure', '1');
        b.textContent = 'Sure? Refund SAR ' + b.getAttribute('data-amount');
        return;
      }
      b.disabled = true;
      b.textContent = 'Refunding...';
      var r = await post('/api/admin/pro/refund-request', { id: b.getAttribute('data-req'), action: 'approve' });
      if (r.ok){ REQ_MSG = 'Approved and refunded. The pass has ended and the fan has been emailed.'; proReload(); return; }
      REQ_MSG = '';
      b.disabled = false;
      b.removeAttribute('data-sure');
      b.textContent = 'Approve';
      var why = (r.data && r.data.reason) || '';
      el('req-out').innerHTML = '<b class="warn">Not refunded.</b> ' + esc(why || (r.data && r.data.error) || ('HTTP ' + r.status))
        + (why === 'dashboard' ? ': this server has no secret key (MOYASAR_VERIFY=webhook). Refund it in the Moyasar dashboard; the webhook then ends the pass, closes this request and emails the fan.' : '')
        + (why === 'failed' ? ': Moyasar refused it. Try once more, or refund from Moyasar\\'s dashboard (this page notices it).' : '')
        + (why === 'off' ? ': payments are switched off, so nothing can be refunded from here.' : '');
    });
  }
  var no = document.querySelectorAll('.req-decline');
  for (var j = 0; j < no.length; j++){
    no[j].addEventListener('click', async function(e){
      var b = e.currentTarget, cell = b.parentNode;
      /* The first press opens the reason; it is emailed to the fan, so it has to be written. */
      var box = cell.querySelector('.req-why');
      if (!box){
        box = document.createElement('input');
        box.type = 'text';
        box.className = 'req-why';
        box.maxLength = 500;
        box.placeholder = 'Reason (emailed to the fan)';
        box.setAttribute('aria-label', 'Reason for declining, emailed to the fan');
        cell.insertBefore(box, b);
        b.textContent = 'Send decline';
        box.focus();
        return;
      }
      if (box.value.trim().length < 3){ el('req-out').textContent = 'Write the reason first: the fan is emailed it.'; box.focus(); return; }
      b.disabled = true;
      var r = await post('/api/admin/pro/refund-request', { id: b.getAttribute('data-req'), action: 'decline', reason: box.value });
      REQ_MSG = r.ok ? 'Declined. The fan has been emailed your reason, and keeps Pro.' : 'Not declined (' + ((r.data && (r.data.reason || r.data.error)) || ('HTTP ' + r.status)) + ').';
      proReload();
    });
  }
}

/* ---- auto-renew ("Keep Pro on", payments v2): who renews, who is failing, who stopped ----
   server/src/payments.ts runRenewals. Switching one off deletes its saved card
   at Moyasar; the Pro already paid for runs to its end. The switch for all of
   it is PRO_AUTORENEW in the server variables: unset, nothing is charged. */
var SUBS = null;
var SUB_MSG = '';
var SUB_STATUS = { active: ['Renewing', ''], failing: ['Failing: retrying', 'warn'], cancelled: ['Cancelled', 'dim'], ended: ['Ended by itself', 'dim'] };
function subsHtml(){
  if (!SUBS || SUBS.error) return '';
  var rows = SUBS.subscriptions || [];
  if (!SUBS.on && !rows.length) return '';
  var html = '<h2 class="sec">Auto-renew</h2>';
  var live = rows.filter(function(x){ return x.status === 'active' || x.status === 'failing'; });
  html += '<p class="lede">' + (SUBS.on
    ? 'On: fans who ticked Keep Pro on are charged every 30 days, 3 days after a reminder email.'
    : 'OFF (PRO_AUTORENEW is not on): nothing is offered and nothing is charged.' + (live.length ? ' ' + fmt(live.length) + ' subscription' + (live.length === 1 ? ' is' : 's are') + ' waiting, and will not be charged while it is off.' : '')) + '</p>';
  if (SUBS.tokensToDelete) html += '<div class="callout warn"><b>' + fmt(SUBS.tokensToDelete) + ' saved card' + (SUBS.tokensToDelete === 1 ? '' : 's') + ' still to delete at Moyasar.</b> Moyasar could not be reached when ' + (SUBS.tokensToDelete === 1 ? 'it was' : 'they were') + ' cancelled; the server tries again every hour.</div>';
  html += '<div class="grid">';
  html += kpi('Renewing', rows.filter(function(x){ return x.status === 'active'; }).length, 'will be charged on their date', true);
  html += kpi('Failing', rows.filter(function(x){ return x.status === 'failing'; }).length, 'a renewal did not go through', true);
  html += kpi('Cancelled', rows.filter(function(x){ return x.status === 'cancelled'; }).length, 'by the fan, a refund or you', true);
  html += kpi('Ended', rows.filter(function(x){ return x.status === 'ended'; }).length, 'retries ran out, or the card expired', true);
  html += '</div>';
  if (!rows.length) return html + '<p class="empty">Nobody has turned auto-renew on yet.</p>';
  var soon = live.slice().sort(function(a, b){ return String(a.nextAt).localeCompare(String(b.nextAt)); });
  html += '<table class="tbl"><thead><tr><th>Who</th><th>Status</th><th>Next renewal (UTC)</th><th>Amount</th><th>Card</th><th>Since</th><th></th></tr></thead><tbody>';
  var all = soon.concat(rows.filter(function(x){ return x.status !== 'active' && x.status !== 'failing'; }));
  for (var i = 0; i < all.length; i++){
    var x = all[i], lab = SUB_STATUS[x.status] || [x.status, ''];
    var on = x.status === 'active' || x.status === 'failing';
    html += '<tr><td>' + (x.username ? '@' + esc(x.username) : '<span class="dim">?</span>') + (x.test ? ' <b class="dim">TEST</b>' : '') + '</td><td>'
      + (lab[1] ? '<span class="' + lab[1] + '">' + esc(lab[0]) + '</span>' : esc(lab[0]))
      + (x.status === 'failing' ? '<br><span class="dim">' + fmt(x.attempts) + ' failed: ' + esc(x.lastError || '') + '</span>' : '')
      + (!on && x.reason ? '<br><span class="dim">' + esc(x.reason) + '</span>' : '') + '</td><td>'
      + (on ? esc(String(x.nextAt || '').slice(0, 16).replace('T', ' ')) + (x.status === 'active' ? '<br><span class="dim">' + (x.remindedAt ? 'reminded ' + esc(String(x.remindedAt).slice(0, 10)) : 'reminder not sent yet') + '</span>' : '') : '<span class="dim">' + esc(String(x.stoppedAt || '').slice(0, 10)) + '</span>')
      + '</td><td>SAR ' + esc(String(x.amount)) + ' / ' + esc(String(x.days)) + ' days</td><td>'
      + esc((ORDER_METHOD[x.method] || x.method || '') + (x.brand ? ' ' + x.brand : '') + (x.lastFour ? ' ..' + x.lastFour : '')) + '</td><td>'
      + esc(String(x.since || '').slice(0, 10)) + ' <span class="dim">#' + esc(String(x.cycle)) + '</span></td><td>'
      + (on ? '<button type="button" class="sub-off" data-sub="' + esc(x.id) + '">Switch off</button>' : '') + '</td></tr>';
  }
  html += '</tbody></table>';
  html += '<p class="note">Switch off stops the renewals for that account and deletes its saved card at Moyasar; the fan is emailed, and keeps Pro until the paid days end. Refunding an order does the same.</p>';
  html += '<p id="sub-out" class="note" role="status" aria-live="polite">' + esc(SUB_MSG) + '</p>';
  return html;
}
function wireSubs(){
  var btns = document.querySelectorAll('.sub-off');
  for (var i = 0; i < btns.length; i++){
    btns[i].addEventListener('click', async function(e){
      var b = e.currentTarget;
      /* Two presses: the first asks, the second switches it off. */
      if (b.getAttribute('data-sure') !== '1'){
        b.setAttribute('data-sure', '1');
        b.textContent = 'Sure? Switch off';
        return;
      }
      b.disabled = true;
      var r = await post('/api/admin/pro/subscription/cancel', { id: b.getAttribute('data-sub') });
      SUB_MSG = r.ok ? 'Switched off. The saved card is deleted at Moyasar and the fan has been emailed.' : 'Not switched off (' + ((r.data && r.data.error) || ('HTTP ' + r.status)) + ').';
      proReload();
    });
  }
}
`;
