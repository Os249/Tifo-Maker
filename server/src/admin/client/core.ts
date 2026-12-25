/** Signing in and out, talking to the server, and loading everything the screens show. */
export const CORE = `window.__tifoAdminLoaded = true;
var UNLOCK_KEY = 'tifo_ai_unlock_v1';
var DATA = null;
var currentDays = (function(){ try { var d = Number(localStorage.getItem('tifo_admin_days')); return d === 7 || d === 90 ? d : 30; } catch(e){ return 30; } })();
/* The free ceiling, for the copy in the AI tab. Mirrors AI_FREE_LIMIT's default
   in server.ts; it is a sentence, not a calculation, so a drift here is cosmetic. */
var AI_LIMIT_HINT = 10;

function el(id){ return document.getElementById(id); }
function getUnlock(){ try { return localStorage.getItem(UNLOCK_KEY); } catch(e){ return null; } }
function setUnlock(t){ try { localStorage.setItem(UNLOCK_KEY, t); } catch(e){} }
function clearUnlock(){ try { localStorage.removeItem(UNLOCK_KEY); } catch(e){} }
function fmt(n){ n = Number(n)||0; return n.toLocaleString(); }
function pct(a, b){ if (!b) return '0%'; return (Math.round((a/b)*1000)/10) + '%'; }
function labelize(s){ return String(s==null?'':s).replace(/_/g,' '); }
function esc(s){ s = String(s==null?'':s); return s.replace(/[&<>"']/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]; }); }
function sum(arr){ var t=0; for (var i=0;i<arr.length;i++){ t += Number(arr[i].count)||0; } return t; }

async function api(path){
  var headers = {};
  var t = getUnlock();
  if (t) headers['x-ai-unlock'] = t;
  var res;
  try { res = await fetch(path, { headers: headers }); }
  catch(e){ return { ok:false, status:0, data:null }; }
  var data = null;
  try { data = await res.json(); } catch(e){ data = null; }
  return { ok: res.ok, status: res.status, data: data };
}
/* A reply link that cannot carry extra mail headers. The address comes from an
   anonymous feedback form: "dev@example.com?bcc=attacker@evil&body=..." made the
   reply open with a hidden BCC and the attacker's text. The server now refuses
   such addresses, and this encodes the characters mailto: treats as structure. */
function mailtoHref(addr){ return 'mailto:' + String(addr).replace(/[?&#%]/g, function(c){ return encodeURIComponent(c); }); }
async function post(path, body){
  var res;
  /* The unlock token travels on admin POSTs too. /api/ai/unlock is the one call
     that has no token yet, and sending nothing there is exactly right. */
  var headers = { 'Content-Type':'application/json' };
  var t = getUnlock();
  if (t) headers['x-ai-unlock'] = t;
  try { res = await fetch(path, { method:'POST', headers: headers, body: JSON.stringify(body) }); }
  catch(e){ return { ok:false, status:0, data:null }; }
  var data = null;
  try { data = await res.json(); } catch(e){ data = null; }
  return { ok: res.ok, status: res.status, data: data };
}

/* DELETE with the token and no body: a JSON content-type with an empty body is
   refused by the server's parser, so this sends neither. */
async function del(path){
  var headers = {};
  var t = getUnlock();
  if (t) headers['x-ai-unlock'] = t;
  var res;
  try { res = await fetch(path, { method:'DELETE', headers: headers }); }
  catch(e){ return { ok:false, status:0, data:null }; }
  var data = null;
  try { data = await res.json(); } catch(e){ data = null; }
  return { ok: res.ok, status: res.status, data: data };
}


function showLogin(message){
  el('login').style.display = '';
  el('shell').classList.remove('in');
  el('dash').style.display = 'none';
  el('ctrls').style.display = 'none';
  el('tabs').style.display = 'none';
  el('bar').style.display = 'none';
  el('msg').textContent = message || '';
}
function showDash(){
  el('login').style.display = 'none';
  el('shell').classList.add('in');
  el('dash').style.display = '';
  el('ctrls').style.display = '';
  el('bar').style.display = '';
}
/* When the figures on screen were read, or that they are being read. */
var STATUS = '';
function setStatus(s){ STATUS = s || ''; var n = el('status'); if (n) n.textContent = STATUS; }

async function init(){
  if (!getUnlock()){ showLogin(''); return; }
  showDash();
  await loadAll();
}

async function doLogin(ev){
  ev.preventDefault();
  var p = el('p').value;
  if (!p){ el('msg').textContent = 'Enter the admin password.'; return; }
  el('msg').textContent = 'Signing in...';
  var r = await post('/api/ai/unlock', { password:p });
  if (!r.ok || !r.data || !r.data.token){ el('msg').textContent = 'Wrong password, or no admin password is configured on the server.'; return; }
  setUnlock(r.data.token);
  el('msg').textContent=''; el('p').value='';
  showDash();
  await loadAll();
}
async function doLogout(){
  clearUnlock();
  /* Clear the cookie as well, or the page keeps being served the dashboard
     module after signing out. Best-effort: a failed clear must not trap anyone
     on a page they are trying to leave. */
  try { await fetch('/api/ai/unlock', { method:'DELETE' }); } catch(e){}
  location.reload();
}

/* Everything the screens show, read once and kept, so moving between screens
   is instant. Changing the period (loadPeriod) reads again only what depends
   on it. Each answer that fails leaves its own screen saying so, except the
   overview: a refusal there means the session is over. */
async function loadAll(){
  setStatus('Loading\u2026');
  el('dash-body').classList.add('busy');
  if (!DATA) el('dash-body').innerHTML = '<p class="loading" role="status">Loading the figures\u2026</p>';
  EVENTS = null; /* the Events tab fetches its own, when it is next shown */
  DAY_CACHE = {};
  var got = await Promise.all([
    api('/api/admin/overview'),
    api('/api/admin/days?from=' + dayAdd(riyadhDay(Date.now()), 1 - DAYS_LOADED)),
    api('/api/admin/traffic?days=' + currentDays),
    api('/api/funnel?days=' + currentDays),
    api('/api/admin/shares?days=' + currentDays),
    api('/api/admin/ai?days=' + currentDays),
    api('/api/admin/feedback?limit=200'),
    api('/api/admin/email'),
    api('/api/admin/soc'),
    api('/api/admin/queue'),
    api('/api/admin/leads?limit=200'),
    api('/api/admin/pro'),
    api('/api/admin/pro/prices'),
    api('/api/admin/pro/orders'),
    api('/api/admin/pro/subscriptions'),
    api('/api/admin/pro/refund-requests'),
    api('/api/admin/pro/launch'),
    api('/api/admin/pro/members')
  ]);
  var ov = got[0];
  el('dash-body').classList.remove('busy');
  if (!ov.ok){
    if (ov.status === 403){ clearUnlock(); showLogin('Wrong or expired password. Sign in again.'); return; }
    setStatus('Failed to load (' + ov.status + ').');
    if (!DATA) el('dash-body').innerHTML = '<div class="callout bad"><b>The dashboard could not load' + (ov.status ? ' (HTTP ' + ov.status + ')' : '') + '.</b> The server or its database may be down. <button type="button" id="again">Try again</button></div>';
    var again = el('again');
    if (again) again.addEventListener('click', function(){ loadAll(); });
    return;
  }
  /* The answer, or what went wrong in the shape every screen checks for. */
  var orError = function(r){ return r.ok && r.data ? r.data : { error: r.status }; };
  var orNull = function(r){ return r.ok && r.data ? r.data : null; };
  daysTake(got[1]);
  LEADS = orError(got[10]);
  QUEUE = orError(got[9]);
  PRO = orError(got[11]);
  PRICES = orError(got[12]);
  ORDERS = orError(got[13]);
  SUBS = orError(got[14]);
  REQS = orError(got[15]);
  LAUNCH = orError(got[16]);
  MEMBERS = orError(got[17]);
  DATA = { ov: ov.data || {}, tr: orNull(got[2]), funnel: orNull(got[3]) || { steps: [] }, sh: orNull(got[4]), ai: orNull(got[5]),
    fb: orNull(got[6]), em: orNull(got[7]), sc: orNull(got[8]), days: currentDays };
  setStatus('Updated ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
  render();
  loadProFunnel();
  loadRatings();
}

/* The period picked at the top of a screen: 7, 30 or 90 days. */
async function loadPeriod(days){
  currentDays = days;
  try { localStorage.setItem('tifo_admin_days', String(days)); } catch(e){}
  paintHead();
  el('dash-body').classList.add('busy');
  var got = await Promise.all([
    api('/api/admin/traffic?days=' + days), api('/api/funnel?days=' + days), api('/api/admin/shares?days=' + days), api('/api/admin/ai?days=' + days)
  ]);
  el('dash-body').classList.remove('busy');
  if (days !== currentDays) return; /* another period was picked meanwhile */
  if (got[0].status === 403 || got[1].status === 403){ clearUnlock(); showLogin('Wrong or expired password. Sign in again.'); return; }
  DATA.tr = got[0].ok ? got[0].data : null;
  DATA.funnel = got[1].ok && got[1].data ? got[1].data : { steps: [] };
  DATA.sh = got[2].ok ? got[2].data : null;
  DATA.ai = got[3].ok ? got[3].data : null;
  DATA.days = days;
  paintSection();
  loadProFunnel();
}
`;
