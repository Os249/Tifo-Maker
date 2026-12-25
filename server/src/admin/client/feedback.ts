/** Feedback: messages from people and enquiries from clubs. */
export const FEEDBACK = `
/* ---------- what people told me ---------- */

var FB_KIND = { bug:['Broken','var(--red)'], idea:['Idea','var(--blue)'], other:['Note','var(--dim)'] };

function timeAgo(iso){
  var s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime())/1000));
  if (s < 90) return 'just now';
  var m = Math.round(s/60); if (m < 60) return m + 'm ago';
  var h = Math.round(m/60); if (h < 24) return h + 'h ago';
  var d = Math.round(h/24); return d === 1 ? 'yesterday' : d + 'd ago';
}

var FB_SHOW = 'open';
var FB_MSG = '';
/* ---- Club enquiries: what a club, an agency or a group wrote on the For clubs page ----
   Stored since the form went up, and counted on the Overview, but never listed: the only way to read one was
   the database. Same shape as a feedback report: who, when, the message, a reply link, Mark handled. */
var LEAD_SHOW = 'open';
var LEAD_MSG = '';
var LEAD_TYPE = { club:'Club', agency:'Agency', ultras:'Supporters group', other:'Other' };
function leadsOpen(){ return (LEADS && LEADS.counts && Number(LEADS.counts.open)) || 0; }
function leadsSection(){
  if (!LEADS || LEADS.error) return '';
  var counts = LEADS.counts || { total:0, open:0 }, items = LEADS.items || [];
  var html = '<h2 class="sec">Club enquiries'
    + (counts.open ? ' <span class="badge warn">' + fmt(counts.open) + ' not handled</span>' : (counts.total ? ' <span class="badge good">all handled</span>' : ''))
    + ' <span class="hint">sent from the For clubs page &middot; all time</span></h2>';
  if (!counts.total && !items.length){
    return html + '<div class="card"><p class="empty">No club has written yet. The form is at the bottom of the For clubs page.</p></div>';
  }
  html += '<p class="note" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">'
    + '<button type="button" class="tab lead-filter" data-lead="open" aria-current="' + (LEAD_SHOW === 'open') + '">Not handled</button>'
    + '<button type="button" class="tab lead-filter" data-lead="all" aria-current="' + (LEAD_SHOW === 'all') + '">Everything</button></p>';
  html += '<p id="lead-out" class="note" role="status" aria-live="polite">' + esc(LEAD_MSG) + '</p>';
  var shown = [];
  for (var k = 0; k < items.length; k++) if (LEAD_SHOW === 'all' || !items[k].handled) shown.push(items[k]);
  if (!shown.length){
    html += '<div class="card"><p class="empty">' + (LEAD_SHOW === 'open' ? 'Nothing is waiting among the newest ' + fmt(items.length) + '.' : 'Nothing here.') + '</p></div>';
  } else {
    html += '<div class="card" style="margin-top:10px">';
    for (var i = 0; i < shown.length; i++){
      var it = shown[i];
      var from = [it.organization, it.orgType ? (LEAD_TYPE[it.orgType] || it.orgType) : ''].filter(Boolean).join(' · ');
      html += '<div class="fbrow leadrow">'
        + '<div class="fbtop">'
        +   '<b>' + esc(it.name) + '</b>'
        +   '<span class="fbwhen">' + esc(timeAgo(it.createdAt)) + (it.handled ? ' &middot; handled' : '') + '</span>'
        +   '<a class="fbmail" href="' + esc(mailtoHref(it.email)) + '">' + esc(it.email) + '</a>'
        +   '<button type="button" class="lead-handle" data-id="' + esc(it.id) + '" data-to="' + (it.handled ? '0' : '1') + '">' + (it.handled ? 'Reopen' : 'Mark handled') + '</button>'
        + '</div>'
        + (from ? '<p class="fbsteps">' + esc(from) + '</p>' : '')
        + '<p class="fbmsg">' + (it.message ? esc(it.message) : '<span class="dim">No message, only the contact details.</span>') + '</p>'
        + '</div>';
    }
    html += '</div>';
  }
  if (counts.total > items.length) html += '<p class="note">The newest ' + fmt(items.length) + ' enquiries are listed; ' + fmt(counts.total - items.length) + ' older ones are counted above but not shown.</p>';
  return html;
}
function wireLeads(){
  var filters = document.querySelectorAll('.lead-filter');
  for (var i = 0; i < filters.length; i++){
    filters[i].addEventListener('click', function(e){ LEAD_SHOW = e.currentTarget.getAttribute('data-lead'); LEAD_MSG = ''; paintSection(); });
  }
  var btns = document.querySelectorAll('.lead-handle');
  for (var j = 0; j < btns.length; j++){
    btns[j].addEventListener('click', async function(e){
      var b = e.currentTarget, id = b.getAttribute('data-id'), to = b.getAttribute('data-to') === '1';
      b.disabled = true;
      var r = await post('/api/admin/leads/' + encodeURIComponent(id) + '/handled', { handled: to });
      if (!r.ok){ b.disabled = false; el('lead-out').textContent = 'Not saved (' + ((r.data && r.data.error) || ('HTTP ' + r.status)) + '). Try again.'; return; }
      var items = (LEADS && LEADS.items) || [];
      for (var k = 0; k < items.length; k++) if (items[k].id === id && !!items[k].handled !== to){
        items[k].handled = to;
        if (LEADS.counts) LEADS.counts.open = Math.max(0, (Number(LEADS.counts.open) || 0) + (to ? -1 : 1));
      }
      LEAD_MSG = to ? 'Marked handled.' : 'Reopened.';
      var y = window.scrollY;
      renderTabs();
      paintSection();
      window.scrollTo(0, y);
    });
  }
}

function feedbackSection(fb){
  var counts = (fb && fb.counts) || { total:0, open:0, bugs:0, ideas:0 };
  var items = (fb && fb.items) || [];
  var html = '<h2 class="sec">What people told me'
    + (counts.open ? ' <span class="badge warn">' + fmt(counts.open) + ' not handled</span>' : ' <span class="badge good">all handled</span>')
    + ' <span class="hint">sent from inside the site &middot; all time</span></h2>';

  if (!counts.total && !items.length){
    return html + '<div class="card"><p class="empty">Nothing reported yet. '
      + 'The form is in the account menu in the editor, and in the footer of every public page.</p></div>';
  }

  var notes = Math.max(0, counts.total - counts.bugs - counts.ideas);
  html += '<div class="grid three">';
  html += stat(counts.open, plural(counts.open, 'report', 'reports'), 'Not handled yet', 'of ' + fmt(counts.total) + ' ever sent',
    'A report stays here until you press Mark handled on it. The number beside Feedback in the menu is this one.');
  html += stat(counts.bugs, plural(counts.bugs, 'report', 'reports'), 'Said something is broken', 'handled or not', '');
  html += stat(counts.ideas, plural(counts.ideas, 'report', 'reports'), 'Ideas', fmt(notes) + ' more are plain notes', 'Broken, ideas and notes add up to everything ever sent.');
  html += '</div>';

  html += '<p class="note" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">'
    + '<button type="button" class="tab fb-filter" data-fb="open" aria-current="' + (FB_SHOW === 'open') + '">Not handled</button>'
    + '<button type="button" class="tab fb-filter" data-fb="all" aria-current="' + (FB_SHOW === 'all') + '">Everything</button></p>';
  html += '<p id="fb-out" class="note" role="status" aria-live="polite">' + esc(FB_MSG) + '</p>';

  var shown = [];
  for (var k = 0; k < items.length; k++) if (FB_SHOW === 'all' || !items[k].handled) shown.push(items[k]);
  if (!shown.length){
    html += '<div class="card"><p class="empty">' + (FB_SHOW === 'open' ? 'Nothing is waiting among the newest ' + fmt(items.length) + '.' : 'Nothing here.') + '</p></div>';
  } else {
    html += '<div class="card" style="margin-top:10px">';
    for (var i=0;i<shown.length;i++){
      var it = shown[i];
      var meta = FB_KIND[it.kind] || FB_KIND.other;
      var c = it.context;
      var ctxLine = c
        ? [c.path, c.browser && c.os ? c.browser + ' on ' + c.os : (c.browser || c.os), c.device, c.viewport]
            .filter(Boolean).join(' · ')
        : 'no diagnostics attached';
      html += '<div class="fbrow">'
        + '<div class="fbtop">'
        +   '<span class="fbkind" style="background:' + meta[1] + '22;color:' + meta[1] + '">' + esc(meta[0]) + '</span>'
        +   '<span class="fbwhen">' + esc(timeAgo(it.createdAt)) + (it.handled ? ' &middot; handled' : '') + '</span>'
        +   (it.email ? '<a class="fbmail" href="' + esc(mailtoHref(it.email)) + '">' + esc(it.email) + '</a>'
                      : '<span class="fbmail dim">no reply address</span>')
        +   '<button type="button" class="fb-handle" data-id="' + esc(it.id) + '" data-to="' + (it.handled ? '0' : '1') + '">' + (it.handled ? 'Reopen' : 'Mark handled') + '</button>'
        + '</div>'
        + '<p class="fbmsg">' + esc(it.message) + '</p>'
        + (it.steps ? '<p class="fbsteps"><b>Doing:</b> ' + esc(it.steps) + '</p>' : '')
        + '<p class="fbctx">' + esc(ctxLine) + '</p>'
        + '</div>';
    }
    html += '</div>';
  }
  if (counts.total > items.length) html += '<p class="note">The newest ' + fmt(items.length) + ' reports are listed; ' + fmt(counts.total - items.length) + ' older ones are counted above but not shown.</p>';
  return html;
}
function wireFeedback(){
  var filters = document.querySelectorAll('.fb-filter');
  for (var i = 0; i < filters.length; i++){
    filters[i].addEventListener('click', function(e){ FB_SHOW = e.currentTarget.getAttribute('data-fb'); FB_MSG = ''; paintSection(); });
  }
  var btns = document.querySelectorAll('.fb-handle');
  for (var j = 0; j < btns.length; j++){
    btns[j].addEventListener('click', async function(e){
      var b = e.currentTarget, id = b.getAttribute('data-id'), to = b.getAttribute('data-to') === '1';
      b.disabled = true;
      var r = await post('/api/admin/feedback/' + encodeURIComponent(id) + '/handled', { handled: to });
      if (!r.ok){ b.disabled = false; el('fb-out').textContent = 'Not saved (' + ((r.data && r.data.error) || ('HTTP ' + r.status)) + '). Try again.'; return; }
      var fb = DATA.fb || {}, items = fb.items || [];
      for (var k = 0; k < items.length; k++) if (items[k].id === id && !!items[k].handled !== to){
        items[k].handled = to;
        if (fb.counts) fb.counts.open = Math.max(0, (Number(fb.counts.open) || 0) + (to ? -1 : 1));
      }
      FB_MSG = to ? 'Marked handled.' : 'Reopened.';
      var y = window.scrollY;
      renderTabs();
      paintSection();
      window.scrollTo(0, y);
    });
  }
}

function feedbackTab(){ return leadsSection() + feedbackSection(DATA.fb); }
`;
