/**
 * Which screens there are, how each is painted, and moving between them.
 *
 * A new screen is one line in TABS: its name, what it answers, the function
 * that returns its HTML and the one that wires its buttons. The menu, the
 * address (#name), the page head and "Copy for Claude" follow from that line.
 */
export const NAV = `
/* period: the screen reads the 7, 30 or 90 days picked at its top. */
var TABS = [
  { id:'board',    label:'Today', about:'Today so far, what is waiting for you, and the last 30 days.', paint:boardSection, wire:wireBoard },
  { id:'days',     label:'Days', about:'Press a day to see everything recorded that day. A day runs from midnight to midnight in Riyadh.', paint:daysTab, wire:wireDays },
  { group:'Needs you' },
  { id:'review',   label:'Review', about:'Reported designs, match photos and stadiums that wait for your decision.', paint:reviewTab, wire:function(){ wireLibrary(); } },
  { id:'feedback', label:'Feedback', about:'What people and clubs wrote to you.', paint:feedbackTab, wire:function(){ wireFeedback(); wireLeads(); } },
  { group:'Audience' },
  { id:'traffic',  label:'Visitors', about:'Who came, where from, and what they opened.', period:true, paint:trafficTab, wire:wireLinkBuilder },
  { id:'funnel',   label:'What they do', about:'Steps in the editor, and where tifos were shared.', period:true, paint:funnelTab },
  { group:'Money' },
  { id:'pro',      label:'Pro and launch', about:'Who holds Pro, the 7-day gift, the launch, and the switches.', period:true, paint:proTab, wire:wireLaunch },
  { id:'orders',   label:'Orders and refunds', about:'Every payment, refund request and renewal.', paint:ordersTab, wire:function(){ wireOrders(); wireRequests(); wireSubs(); } },
  { id:'members',  label:'Members', about:'The accounts that hold Pro, and what they use it for.', paint:membersTab, wire:function(){ wireMembers(); wireLookup(); } },
  { id:'prices',   label:'Price research', about:'What people said they would pay.', paint:pricesTab, wire:wirePrices },
  { group:'Product' },
  { id:'ai',       label:'AI', about:'What the AI designer made, what failed and why, and what it cost.', period:true, paint:aiTab },
  { id:'events',   label:'Events', about:'Tifo events: make one, change one, and see its entries.', paint:eventsTab, wire:wireEvents },
  { id:'library',  label:'Library', about:'Designs and stadiums, and the ones people like most.', paint:libraryTab },
  { group:'Under the hood' },
  { id:'email',    label:'Email', about:'Whether the site can send email, and a test.', paint:emailTab, wire:wireEmailTest },
  { id:'security', label:'Security', about:'Attacks, blocked requests, alerts, and how the site is set up.', paint:securityTab, wire:wireSecurity }
];
/* The five places in reach of a thumb on a phone. The last opens the menu. */
var BAR = [['board', 'Today'], ['days', 'Days'], ['traffic', 'Visitors'], ['orders', 'Orders'], ['menu', 'Menu']];
var currentTab = 'board';

function tabOf(id){
  for (var i = 0; i < TABS.length; i++) if (TABS[i].id && TABS[i].id === id) return TABS[i];
  return null;
}
/* #days/2026-12-24 is one day of the Days screen; everything else is #name. */
function readAddress(){
  var h = (location.hash || '').replace('#', '').split('/');
  if (tabOf(h[0])){
    if (h[0] === 'days' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(h[1] || '')) dayPick(h[1]);
    return h[0];
  }
  try { var saved = localStorage.getItem('tifo_admin_tab'); if (saved && tabOf(saved)) return saved; } catch(e){}
  return 'board';
}
function addressOf(id){ return '#' + (id === 'days' && DAY.sel ? 'days/' + DAY.sel : id); }

/* What is waiting for the owner, by screen: the only numbers the menu shows. */
function waitingCounts(){
  var qc = queueCounts();
  var reqs = (REQS && REQS.requests) || [], pending = 0;
  for (var i = 0; i < reqs.length; i++) if (reqs[i].status === 'pending') pending++;
  var look = (ORDERS && ORDERS.stats && Number(ORDERS.stats.review)) || 0;
  var fb = (DATA && DATA.fb && DATA.fb.counts) || {};
  return {
    review: qc.reports + qc.photos + qc.stadiums,
    orders: pending + look, refunds: pending, look: look,
    feedback: (Number(fb.open) || 0) + leadsOpen(),
    enquiries: leadsOpen(),
    security: DATA ? socFiring().length : 0
  };
}
function tabBadge(id){
  if (!DATA) return '';
  var n = waitingCounts()[id];
  return n ? '<span class="pill warn" title="Waiting for you">' + fmt(n) + '</span>' : '';
}

function renderTabs(){
  var html = '', bar = '', i, k;
  for (i = 0; i < TABS.length; i++){
    var tb = TABS[i];
    if (tb.group){ html += '<span class="grp">' + esc(tb.group) + '</span>'; continue; }
    html += '<button class="tab" type="button" data-tab="' + tb.id + '" aria-current="' + (tb.id === currentTab) + '">'
      + icon(tb.id) + '<span>' + esc(tb.label) + '</span>' + tabBadge(tb.id) + '</button>';
  }
  el('tabs').innerHTML = html;
  var w = waitingCounts(), all = w.review + w.feedback + w.security, onBar = false;
  for (i = 0; i < BAR.length; i++) if (BAR[i][0] === currentTab) onBar = true;
  for (i = 0; i < BAR.length; i++){
    var id = BAR[i][0], menu = id === 'menu', n = menu ? all : (w[id] || 0);
    bar += '<button type="button" data-go="' + id + '"' + (menu ? ' id="menu" aria-expanded="false" aria-controls="ctrls"' : '') + ' aria-current="' + (menu ? !onBar : id === currentTab) + '">'
      + icon(id) + '<span>' + BAR[i][1] + '</span>' + (n ? '<span class="pill warn">' + fmt(n) + '</span>' : '') + '</button>';
  }
  el('bar').innerHTML = bar;
  var btns = el('tabs').querySelectorAll('.tab');
  for (k = 0; k < btns.length; k++) btns[k].addEventListener('click', function(e){ selectTab(e.currentTarget.getAttribute('data-tab')); });
  btns = el('bar').querySelectorAll('button');
  for (k = 0; k < btns.length; k++) btns[k].addEventListener('click', function(e){
    var to = e.currentTarget.getAttribute('data-go');
    if (to === 'menu') openMenu(!document.documentElement.classList.contains('menu-open')); else selectTab(to);
  });
}
/* On a phone the menu is a sheet over the page. */
function openMenu(on){
  document.documentElement.classList.toggle('menu-open', on);
  var b = el('menu');
  if (b) b.setAttribute('aria-expanded', String(on));
  if (on){ var cur = el('tabs').querySelector('[aria-current="true"]'); if (cur) cur.focus(); }
}

function selectTab(id, keepPlace){
  currentTab = id;
  openMenu(false);
  try { localStorage.setItem('tifo_admin_tab', id); } catch(e){}
  if (location.hash !== addressOf(id)) history.replaceState(null, '', addressOf(id));
  renderTabs();
  paintHead();
  paintSection();
  if (!keepPlace) window.scrollTo(0, 0);
}

/* The top of every screen: its name, what it answers, the period where there
   is one, and the two things that work everywhere. */
function paintHead(){
  var t = tabOf(currentTab), html = '', d, days = [7, 30, 90];
  document.title = t.label + ' \\u00b7 TifoMaker admin';
  html += '<div class="phead"><div><h1>' + esc(t.label) + '</h1><p>' + esc(t.about) + '</p></div><div class="pctl">';
  if (t.period){
    html += '<div class="seg" role="group" aria-label="Period">';
    for (d = 0; d < days.length; d++) html += '<button type="button" data-days="' + days[d] + '" aria-pressed="' + (days[d] === currentDays) + '">' + days[d] + ' days</button>';
    html += '</div>';
  }
  html += '<button type="button" id="copy-page" title="This screen as plain text, ready to paste into a chat with Claude">Copy for Claude</button>'
    + '<button type="button" id="refresh">Refresh</button>'
    + '<span class="when" id="status" role="status">' + esc(STATUS) + '</span></div></div>'
    + '<div class="jump" id="jump" hidden></div>';
  el('page-head').innerHTML = html;
  el('refresh').addEventListener('click', function(){ loadAll(); });
  el('copy-page').addEventListener('click', copyPage);
  var seg = el('page-head').querySelectorAll('[data-days]');
  for (d = 0; d < seg.length; d++) seg[d].addEventListener('click', function(e){ loadPeriod(Number(e.currentTarget.getAttribute('data-days'))); });
}
/* Long screens get their headings as buttons at the top. */
function paintJump(){
  var heads = el('dash-body').querySelectorAll('h2.sec'), box = el('jump');
  if (!box) return;
  box.textContent = '';
  box.hidden = heads.length < 4 || currentTab === 'days';
  if (box.hidden) return;
  for (var i = 0; i < heads.length; i++){
    var name = '';
    for (var k = 0; k < heads[i].childNodes.length; k++) if (heads[i].childNodes[k].nodeType === 3) name += heads[i].childNodes[k].textContent;
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = name.trim();
    b.addEventListener('click', (function(h){ return function(){ h.scrollIntoView(); }; })(heads[i]));
    box.appendChild(b);
  }
}

function paintSection(){
  if (!DATA) return;
  var t = tabOf(currentTab);
  el('dash-body').innerHTML = t.paint();
  /* A table wider than the screen scrolls inside its card, never the page. */
  var tables = el('dash-body').querySelectorAll('table');
  for (var i = 0; i < tables.length; i++){
    if (tables[i].closest('.scroll')) continue;
    var box = document.createElement('div');
    box.className = 'scroll fit';
    tables[i].parentNode.insertBefore(box, tables[i]);
    box.appendChild(tables[i]);
  }
  paintJump();
  if (t.wire) t.wire();
}

/* ---- the screen as text ----
   For pasting into a chat with Claude: headings, figures, lists and tables as
   Markdown, with nothing on it that is not on the screen. */
function pageText(root){
  var out = [], clean = function(n){ return n ? String(n.textContent).replace(/\\s+/g, ' ').trim() : ''; };
  var part = function(n, sel){ return clean(n.querySelector(sel)); };
  function table(t){
    var rows = t.querySelectorAll('tr'), lines = [];
    for (var r = 0; r < rows.length; r++){
      var cells = [], c = rows[r].children;
      for (var k = 0; k < c.length; k++) cells.push(clean(c[k]).replace(/[|]/g, '/'));
      lines.push('| ' + cells.join(' | ') + ' |');
      if (r === 0) lines.push('|' + cells.map(function(){ return ' --- |'; }).join(''));
    }
    out.push('', lines.join('\\n'), '');
  }
  function walk(n){
    if (n.nodeType !== 1 || n.hidden) return;
    var c = n.classList, tag = n.tagName;
    if (tag === 'H2') out.push('', '## ' + clean(n), '');
    else if (tag === 'H3') out.push('', '### ' + clean(n), '');
    else if (tag === 'TABLE') table(n);
    else if (c.contains('calgrid') || c.contains('callegend') || c.contains('k-how') || c.contains('plot') || c.contains('xs') || c.contains('keys') || c.contains('spark') || /^(FORM|SELECT|INPUT|TEXTAREA|SUMMARY|IFRAME|SCRIPT)$/.test(tag)) return;
    else if (c.contains('hero')) out.push('- ' + part(n, '.hl') + ': ' + part(n, '.hv') + (part(n, '.hs') ? ' (' + part(n, '.hs') + ')' : ''));
    else if (n.querySelector(':scope > .k-val')) out.push('- ' + part(n, '.k-lab') + ': ' + [].map.call(n.querySelector('.k-val').childNodes, function(x){ return String(x.textContent).trim(); }).join(' ') + (part(n, '.k-sub') ? ' (' + part(n, '.k-sub') + ')' : ''));
    else if (c.contains('fig')) out.push('- ' + part(n, '.fl') + ': ' + part(n, '.fv') + (part(n, '.fu') ? ' (' + part(n, '.fu') + ')' : ''));
    else if (c.contains('row')) out.push('- ' + part(n, '.nm') + ': ' + part(n, '.vv'));
    else if (c.contains('step') || c.contains('frow') || c.contains('why')) out.push('- ' + [].map.call(n.children, clean).filter(Boolean).join(': '));
    else if (tag === 'A' && n.parentNode.classList.contains('todo')) out.push('- ' + part(n, '.tl') + ': ' + part(n, '.tn'));
    else if (c.contains('lt')) out.push('', '### ' + clean(n));
    else if (tag === 'P' || c.contains('callout') || c.contains('posture-row') || c.contains('fbrow')) { if (clean(n)) out.push(clean(n)); }
    else for (var i = 0; i < n.children.length; i++) walk(n.children[i]);
  }
  walk(root);
  return out.join('\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
}
async function copyPage(){
  var t = tabOf(currentTab), b = el('copy-page');
  var text = '# TifoMaker admin: ' + t.label + (t.period ? ', last ' + currentDays + ' days' : '') + '\\n' + t.about
    + '\\nRead at ' + riyadh(new Date().toISOString()) + '. "Not recorded" means nobody was counting; 0 means nothing happened.\\n\\n' + pageText(el('dash-body')) + '\\n';
  try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; }
  catch(e){ b.textContent = 'Could not copy'; }
  setTimeout(function(){ b.textContent = 'Copy for Claude'; }, 2000);
}
`;
