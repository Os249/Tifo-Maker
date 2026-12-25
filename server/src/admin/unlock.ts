/**
 * The unlock form, and nothing else.
 *
 * Deliberately knows one endpoint. On success the server sets an HttpOnly
 * cookie alongside the token, and the reload is what makes the page come back
 * carrying the dashboard module. The token still goes to localStorage because
 * that is what every data request sends as a header — the cookie authorises
 * exactly one thing, fetching a script, and no state-changing request accepts it.
 */
export const ADMIN_UNLOCK_JS = `
var UNLOCK_KEY = 'tifo_ai_unlock_v1';
function el(id){ return document.getElementById(id); }
function have(){ try { return !!localStorage.getItem(UNLOCK_KEY); } catch(e){ return false; } }

/* Already signed in and the dashboard module loaded: leave it alone. */
if (!window.__tifoAdminLoaded) {
  var login = el('login');
  if (login) login.style.display = '';
  var form = el('login-form') || login;
  if (form) form.addEventListener('submit', async function(ev){
    ev.preventDefault();
    var p = el('p').value;
    var msg = el('msg');
    if (!p){ msg.textContent = 'Enter the admin password.'; return; }
    msg.textContent = 'Signing in...';
    var res, data = null;
    try {
      res = await fetch('/api/ai/unlock', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ password: p }) });
      data = await res.json();
    } catch(e){ msg.textContent = 'Could not reach the server.'; return; }
    if (!res.ok || !data || !data.token){
      msg.textContent = 'Wrong password, or no admin password is configured on the server.';
      return;
    }
    try { localStorage.setItem(UNLOCK_KEY, data.token); } catch(e){}
    el('p').value = '';
    location.reload();
  });
  if (have() && !window.__tifoAdminLoaded) {
    /* localStorage says unlocked but the page came back without the dashboard,
       so the cookie has expired. Say so rather than showing a blank shell. */
    var m = el('msg');
    if (m) m.textContent = 'Your session expired. Enter the password again.';
  }
}
`;
