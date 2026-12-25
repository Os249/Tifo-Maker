/** Review: reported designs, match photos and stadiums waiting for a decision. */
export const REVIEW = `
function reviewTab(){ return reviewQueues(); }


/* ---- review queues (Library tab) ----

   The work is shown where the count is. Everything a decision needs is on the
   card: a picture (the seat plan for a stadium, the photo, the design's
   thumbnail), who sent it and when, and the two actions. Every request carries
   the unlock token in a header; the server writes each decision to the
   security audit under this session's id. */
var QUEUE = null;
var IMG_CACHE = {};

/* How much is waiting. The queue itself is the truth once it has loaded — the
   overview's counts are a separate query and, in memory mode, not kept at all —
   and after each decision only the queue is updated. */
function queueCounts(){
  var mod = (DATA && DATA.ov && DATA.ov.moderation) || {};
  if (QUEUE && !QUEUE.error){
    /* Each list holds 100 at most. A full list means there may be more, and the
       overview's own count (no ceiling) is then the one to believe. */
    var full = function(list, total){ list = list || []; return list.length >= 100 ? Math.max(list.length, Number(total) || 0) : list.length; };
    return { reports: full(QUEUE.reports, mod.openReports), photos: full(QUEUE.photos, mod.unverifiedPhotos), stadiums: full(QUEUE.stadiums, mod.pendingStadiums) };
  }
  return { reports: Number(mod.openReports)||0, photos: Number(mod.unverifiedPhotos)||0, stadiums: Number(mod.pendingStadiums)||0 };
}

function whenLabel(iso){ try { return timeAgo(iso); } catch(e){ return ''; } }

function stadiumItem(st){
  var meta = [];
  meta.push(esc(st.country || 'no country given'));
  if (st.seats) meta.push('<b>' + fmt(st.seats) + '</b> seats');
  meta.push(fmt(st.tiers) + (st.tiers === 1 ? ' tier' : ' tiers'));
  return '<div class="qitem" data-kind="stadium" data-id="' + esc(st.id) + '">'
    + '<div class="qpic">' + (st.planSvg ? st.planSvg : 'no preview: the seat map could not be built') + '</div>'
    + '<div class="qname">' + esc(st.name) + '</div>'
    + '<div class="qmeta">' + meta.join(' &middot; ') + '<br>sent by <b>' + esc(st.submitter ? '@' + st.submitter : 'a signed-out visitor') + '</b> &middot; ' + esc(whenLabel(st.createdAt)) + '</div>'
    + '<div class="qerr"></div>'
    + '<div class="qacts"><button type="button" class="primary" data-act="approve">Approve</button>'
    + '<button type="button" class="danger" data-act="reject">Reject</button></div></div>';
}

function photoItem(ph){
  var src = '/api/admin/photos/' + encodeURIComponent(ph.id) + '/image';
  return '<div class="qitem" data-kind="photo" data-id="' + esc(ph.id) + '">'
    + '<div class="qpic" data-img="' + esc(src) + '">' + (IMG_CACHE[src] ? '<img alt="" src="' + IMG_CACHE[src] + '">' : 'loading...') + '</div>'
    + '<div class="qname">' + esc(ph.caption || 'No caption') + '</div>'
    + '<div class="qmeta">on <a href="/d/' + encodeURIComponent(ph.designId) + '" target="_blank" rel="noopener">' + esc(ph.designTitle || 'a deleted design') + '</a> &middot; ' + esc(whenLabel(ph.createdAt)) + '</div>'
    + '<div class="qerr"></div>'
    + '<div class="qacts"><button type="button" class="primary" data-act="verify">Verify as genuine</button>'
    + '<button type="button" class="danger" data-act="delete">Delete</button></div></div>';
}

function reportItem(r){
  var gone = r.targetTitle === null;
  var src = '/api/admin/designs/' + encodeURIComponent(r.targetId) + '/thumbnail.png';
  var pic = (!gone && r.targetHasThumbnail)
    ? '<div class="qpic" data-img="' + esc(src) + '">' + (IMG_CACHE[src] ? '<img alt="" src="' + IMG_CACHE[src] + '">' : 'loading...') + '</div>'
    : '<div class="qpic">' + (gone ? 'design deleted' : 'no thumbnail') + '</div>';
  return '<div class="qitem" data-kind="report" data-id="' + esc(r.id) + '" data-target="' + esc(r.targetId) + '">'
    + pic
    + '<div class="qname">' + (gone ? '<em>(design deleted)</em>' : '<a href="/d/' + encodeURIComponent(r.targetId) + '" target="_blank" rel="noopener">' + esc(r.targetTitle) + '</a>')
    + (r.targetIsPublic === false ? ' <span class="badge">already hidden</span>' : '') + '</div>'
    + '<div class="qmeta">reported for <b>' + esc(r.reason) + '</b>' + (gone ? '' : ' &middot; by @' + esc(r.targetOwner || 'unknown')) + ' &middot; ' + esc(whenLabel(r.createdAt)) + '</div>'
    + '<div class="qerr"></div>'
    + '<div class="qacts"><button type="button" data-act="dismiss">Dismiss</button>'
    + (gone ? '' : '<button type="button" class="danger" data-act="takedown">Take down</button>') + '</div></div>';
}

function queueGroup(id, title, items, render, empty){
  var html = '<div class="qhead" id="q-' + id + '">' + esc(title) + ' <span class="badge' + (items.length ? ' warn' : '') + '">' + fmt(items.length) + '</span></div>';
  if (!items.length) return html + '<div class="card"><p class="empty">' + esc(empty) + '</p></div>';
  html += '<div class="qgrid">';
  for (var i = 0; i < items.length; i++) html += render(items[i]);
  return html + '</div>';
}

function reviewQueues(){
  var qc = queueCounts();
  var queue = qc.reports + qc.photos + qc.stadiums;
  var html = '<h2 class="sec">Waiting for review ' + (queue ? '<span class="badge warn">' + fmt(queue) + ' waiting</span>' : '<span class="badge good">all clear</span>') + '</h2>';
  if (!QUEUE || QUEUE.error){
    var why = QUEUE && (QUEUE.error === 401 || QUEUE.error === 403)
      ? 'This admin session was refused. Sign out and sign in again with the admin password.'
      : 'The review queue could not be loaded' + (QUEUE && QUEUE.error ? ' (HTTP ' + QUEUE.error + ')' : '') + '. Try Refresh.';
    return html + '<div class="callout bad"><b>Could not load the queue.</b> ' + esc(why) + '</div>';
  }
  html += queueGroup('stadiums', 'Stadium submissions', QUEUE.stadiums || [], stadiumItem,
    QUEUE.stadiumsEnabled === false ? 'Community stadium submissions are switched off on this server.' : 'No stadium is waiting for review.');
  html += queueGroup('photos', 'Match photos to verify', QUEUE.photos || [], photoItem, 'No photo is waiting to be verified.');
  html += queueGroup('reports', 'Reported designs', QUEUE.reports || [], reportItem, 'No open reports.');
  html += '<p class="note">Approving a stadium puts it in everyone&#39;s stadium picker. Verifying a photo marks it as a genuine match-day photo on its design. Taking a design down makes it private and closes its reports; the owner keeps it. Every decision is written to the Security tab&#39;s audit log.</p>';
  return html;
}

/* Images need the token, so they are fetched rather than linked, and kept as
   data: URLs (the page's CSP allows data:, not blob:) so a repaint after a
   decision does not download them again. */
function loadQueueImages(){
  var nodes = document.querySelectorAll('.qpic[data-img]');
  for (var i = 0; i < nodes.length; i++){
    (function(node){
      var src = node.getAttribute('data-img');
      if (IMG_CACHE[src] || node.getAttribute('data-loading')) return;
      node.setAttribute('data-loading', '1');
      var headers = {}; var t = getUnlock(); if (t) headers['x-ai-unlock'] = t;
      fetch(src, { headers: headers }).then(function(res){
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.blob();
      }).then(function(blob){
        return new Promise(function(resolve){
          var fr = new FileReader();
          fr.onload = function(){ resolve(String(fr.result)); };
          fr.readAsDataURL(blob);
        });
      }).then(function(url){
        IMG_CACHE[src] = url;
        node.innerHTML = '<img alt="" src="' + url + '">';
      }).catch(function(){ node.textContent = 'image unavailable'; });
    })(nodes[i]);
  }
}

var QUEUE_ACTIONS = {
  approve:  { kind:'stadium', run: function(id){ return post('/api/stadiums/' + encodeURIComponent(id) + '/review', { approve: true }); } },
  reject:   { kind:'stadium', ask:'Reject this stadium submission? It will not appear in the picker.',
              run: function(id){ return post('/api/stadiums/' + encodeURIComponent(id) + '/review', { approve: false }); } },
  verify:   { kind:'photo', run: function(id){ return post('/api/admin/photos/' + encodeURIComponent(id) + '/verify', { verified: true }); } },
  'delete': { kind:'photo', ask:'Delete this photo for good? This cannot be undone.',
              run: function(id){ return del('/api/admin/photos/' + encodeURIComponent(id)); } },
  dismiss:  { kind:'report', run: function(id){ return post('/api/admin/reports/' + encodeURIComponent(id) + '/dismiss', {}); } },
  takedown: { kind:'report', ask:'Take this design down? It becomes private and its open reports are closed.',
              run: function(id, item){ return post('/api/admin/designs/' + encodeURIComponent(item.getAttribute('data-target')) + '/takedown', {}); } }
};

/* After a decision the item leaves the queue and every count that mentions it
   drops with it: the section, the tab badge and the Board's cards. */
function settleQueueItem(kind, id, item){
  if (kind === 'stadium'){
    QUEUE.stadiums = (QUEUE.stadiums || []).filter(function(x){ return x.id !== id; });
  } else if (kind === 'photo'){
    QUEUE.photos = (QUEUE.photos || []).filter(function(x){ return x.id !== id; });
  } else {
    /* A takedown closes every open report on that design, not just this one. */
    var target = item.getAttribute('data-target');
    QUEUE.reports = (QUEUE.reports || []).filter(function(x){ return x.id !== id && !(item.__takedown && x.targetId === target); });
  }
  var y = window.scrollY;
  renderTabs();
  paintSection();
  window.scrollTo(0, y);
}

function wireLibrary(){
  loadQueueImages();
  var body = el('dash-body');
  if (!body || body.__queueWired) return;
  body.__queueWired = true;
  body.addEventListener('click', async function(e){
    var btn = e.target && e.target.closest ? e.target.closest('button[data-act]') : null;
    if (!btn || currentTab !== 'review') return;
    var item = btn.closest('.qitem');
    var act = QUEUE_ACTIONS[btn.getAttribute('data-act')];
    if (!item || !act) return;
    if (act.ask && !window.confirm(act.ask)) return;
    var id = item.getAttribute('data-id');
    var err = item.querySelector('.qerr');
    item.classList.add('busy');
    if (err) err.textContent = '';
    var r = await act.run(id, item);
    if (r.ok || r.status === 404){
      /* 404: someone (another tab, the editor panel) already decided it. */
      item.__takedown = btn.getAttribute('data-act') === 'takedown';
      if (btn.getAttribute('data-act') === 'approve' && r.ok && DATA.ov && DATA.ov.moderation){
        DATA.ov.moderation.approvedStadiums = (Number(DATA.ov.moderation.approvedStadiums)||0) + 1;
      }
      settleQueueItem(act.kind, id, item);
      return;
    }
    item.classList.remove('busy');
    if (err) err.textContent = (r.status === 401 || r.status === 403)
      ? 'Refused: this admin session has expired. Sign out and sign in again.'
      : 'Did not go through' + (r.status ? ' (HTTP ' + r.status + ')' : ': no connection') + '. Try again.';
  });
}
`;
