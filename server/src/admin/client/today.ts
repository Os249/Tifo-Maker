/** Today: how the day is going, what waits for the owner, the last 30 days, and the totals. */
export const TODAY = `
function todoRow(n, label, where, href){
  n = Number(n) || 0;
  return '<a class="' + (n ? '' : 'clear') + '" href="' + esc(href) + '"><span class="tn">' + fmt(n) + '</span>'
    + '<span class="tl">' + esc(label) + '</span><span class="tg">' + esc(where) + ' &rarr;</span></a>';
}
/* Who holds Pro and what it has earned: the same three figures here and on
   Pro and launch, from the lists the Members and Orders screens show. */
function proHeadline(){
  var html = '';
  if (MEMBERS && !MEMBERS.error){
    var c = memCounts(memAccounts());
    html += stat(c.now, plural(c.now, 'account', 'accounts'), 'Hold Pro now',
      fmt(c.paid) + ' bought, ' + fmt(c.hand) + ' given by you, ' + fmt(c.gift) + ' on the 7-day gift',
      'Accounts with a pass that has started and has not ended or been revoked. An account with two passes counts once, under the one that makes it Pro now. A purchase made with test keys counts as bought, and is marked TEST on Members.');
  } else {
    html += stat('?', '', 'Hold Pro now', 'the member list did not load', '');
  }
  if (ORDERS && !ORDERS.error){
    var n = ORDERS.stats || {};
    html += stat('SAR ' + fmt((n.revenue || 0) / 100), '', 'Kept, all time',
      fmt(n.paid || 0) + plural(n.paid || 0, ' paid order', ' paid orders') + ', before Moyasar fees',
      'Real-money orders that are paid and have not been refunded. Refunded orders and test orders are left out, so this is what stayed with you.');
    html += stat(n.refunded || 0, plural(n.refunded || 0, 'order', 'orders'), 'Refunded, all time', 'the whole amount went back', '');
  }
  return html;
}
function waitingHtml(){
  var w = waitingCounts(), qc = queueCounts(), busy = '', clear = '', none = 0;
  function add(n, label, where, href){
    if (Number(n)) busy += todoRow(n, label, where, href);
    else { clear += todoRow(n, label, where, href); none++; }
  }
  add(w.refunds, 'Refund requests to answer', 'Orders and refunds', '#orders');
  if (w.look) add(w.look, 'Orders paid at the wrong amount', 'Orders and refunds', '#orders');
  add(qc.stadiums, 'Stadium submissions to review', 'Review', '#review');
  add(qc.photos, 'Match photos to verify', 'Review', '#review');
  add(qc.reports, 'Reported designs', 'Review', '#review');
  add(w.feedback - w.enquiries, 'Feedback not marked handled', 'Feedback', '#feedback');
  add(w.enquiries, 'Club enquiries not marked handled', 'Feedback', '#feedback');
  add(w.security, 'Security alerts firing', 'Security', '#security');
  return '<h2 class="sec">Waiting for you' + (busy ? '' : ' <span class="badge good">nothing</span>') + '</h2>'
    + (busy ? '<div class="todo">' + busy + '</div>' : '')
    + (none ? '<details class="fold"' + (busy ? '' : ' open') + '><summary>' + (busy ? 'Clear: ' + none + ' more ' + plural(none, 'list', 'lists') : 'Everything is clear') + '</summary><div class="todo">' + clear + '</div></details>' : '');
}
function boardSection(){
  var ov = DATA.ov, t = ov.totals || {}, r7 = ov.recent7d || {};
  var html = '';
  if (DAYS.error) html += '<div class="callout bad"><b>The daily figures did not load</b> (HTTP ' + esc(DAYS.error) + '). Everything else on this page did.</div>';
  html += '<div class="heroes">';
  var keys = ['visitors', 'views', 'signups', 'designs', 'income', 'bots'];
  for (var i = 0; i < keys.length; i++) html += heroCard(keys[i], DAYS.today, { spark: true, go: true });
  html += '</div>' + gapNote(DAYS.today) + waitingHtml();

  html += '<h2 class="sec">The last 30 days <span class="hint">press a bar to open its day</span></h2><div class="grid pair">';
  html += dayChart(['visitors'], 30) + dayChart(['signups'], 30) + dayChart(['designs'], 30) + dayChart(['income'], 30);
  html += '</div>';

  html += '<h2 class="sec">Pro and money</h2><div class="grid three">' + proHeadline() + '</div>';

  var drafts = Math.max(0, (t.designs || 0) - (t.publicDesigns || 0) - (t.trashedDesigns || 0));
  html += '<h2 class="sec">The site so far <span class="hint">all time</span></h2><div class="grid tight">';
  html += stat(t.users, 'accounts', 'Signed up', fmt(r7.signups) + ' in the last 7 days', 'Every account that exists now. A deleted account leaves this number.');
  html += stat(t.designs, 'designs', 'Saved', fmt(t.publicDesigns) + ' published, ' + fmt(drafts) + ' private, ' + fmt(t.trashedDesigns) + ' in the Trash',
    'Every design row: private drafts, published ones and ones in the Trash (kept 30 days, then removed for good). ' + fmt(r7.designs) + ' were made in the last 7 days.');
  html += stat(t.publicDesigns, 'designs', 'Published', 'of which ' + fmt(t.templates) + plural(t.templates, ' is a template', ' are templates'), 'Designs marked public. Templates are published designs too, so they are inside this number, not beside it.');
  html += aiBoardKpi();
  html += stat(t.leads, 'leads', 'Club enquiries', fmt(r7.leads) + ' in the last 7 days', 'Messages sent from the For clubs page. Read and answer them under Feedback.');
  return html + '</div>';
}
function wireBoard(){
  var h = el('dash-body').querySelectorAll('button.hero');
  for (var i = 0; i < h.length; i++) h[i].addEventListener('click', function(e){
    DAY.metric = e.currentTarget.getAttribute('data-metric');
    openDay(DAYS.today);
  });
}

/* The total comes from ai_events. The old meter holds only the current hour. */
function aiBoardKpi(){
  var a = DATA.ai;
  if (!a || a.unavailable || !a.totals) return stat('?', '', 'AI designs delivered', 'history is not recorded on this server', '');
  return stat(a.totals.model, 'designs', 'AI designs delivered', 'of ' + fmt(a.totals.all) + ' AI requests of every kind',
    'Requests to the AI designer that came back with a design, all time. The larger number is every AI request: refusals, the quick designer, Polish, photo reading and chat included.');
}

function libraryTab(){
  var ov = DATA.ov, t = ov.totals || {}, mod = ov.moderation || {};
  var drafts = Math.max(0, (t.designs || 0) - (t.publicDesigns || 0) - (t.trashedDesigns || 0));
  var html = '<h2 class="sec">The library <span class="hint">all time</span></h2><div class="grid three">';
  html += stat(t.designs, 'designs', 'Saved', fmt(drafts) + ' private, ' + fmt(t.trashedDesigns) + ' in the Trash', 'Every design row, whatever its state. Designs in the Trash are removed for good after 30 days.');
  html += stat(t.publicDesigns, 'designs', 'Published', 'of which ' + fmt(t.templates) + plural(t.templates, ' is a template', ' are templates'), 'Designs marked public. Templates are inside this number.');
  html += stat(mod.approvedStadiums, 'stadiums', 'Approved from the community', 'live in the stadium picker', '');
  html += '</div>';

  html += '<h2 class="sec">Leaderboards <span class="hint">all time</span></h2><div class="grid two">';
  html += tableCard(['Most-viewed published designs (top 6)','Views','Likes minus dislikes'], ov.topDesigns,
    [function(d){ return d.title || 'Untitled'; }, function(d){ return d.views; }, function(d){ return d.likeScore; }]);
  html += tableCard(['Stadium (top 8, by its code name)','Designs saved on it'], ov.topStadiums,
    [function(d){ return d.templateId; }, function(d){ return d.count; }]);
  html += '</div>';
  html += '<h2 class="sec">New designs <span class="hint">last 90 days</span></h2>' + dayChart(['designs'], 90);
  return html + '<p class="note">The designs, photos and stadiums waiting for a decision are on <a href="#review">Review</a>.</p>';
}
`;
