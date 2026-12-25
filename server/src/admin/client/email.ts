/** Email: whether the site can send, and a test. */
export const EMAIL = `
/* ---- email: is anything actually being delivered ----
   This tab exists because a verification email that never arrives used to leave
   no trace anywhere a human would look. A missing API key, a refused key, an
   unverified sending domain and an exhausted daily quota all present to the
   person signing up as the same silence, and they need four different fixes. */
function emailTab(){
  var em = DATA.em;
  if (!em) return '<h2 class="sec">Sending</h2><p class="note">Could not read the email status.</p>';
  var bad = !em.delivering || (em.lastError && (!em.lastSentAt || em.lastErrorAt > em.lastSentAt));
  var html = '<h2 class="sec">Sending</h2>';
  html += '<p class="lede">' + (bad ? '<b class="warn">' : '') + esc(em.summary) + (bad ? '</b>' : '') + '</p>';
  html += '<div class="grid">';
  var real = em.provider === 'resend';
  html += stat(real ? 'Resend' : 'Log only', '', 'Mail service', real ? 'messages go out' : 'nothing is delivered to anyone', '');
  html += stat(em.sent, plural(em.sent, 'message', 'messages'), real ? 'Accepted by the mail service' : 'Written to the log, not sent', 'since the last deploy',
    'Counted in memory, so it starts again from zero at each deploy. Accepted means the mail service took it, not that it reached an inbox.');
  html += stat(em.failed, plural(em.failed, 'message', 'messages'), 'Did not go', 'since the last deploy', 'Refused by the mail service, or it could not be reached (a timeout counts).');
  html += '</div>';
  html += '<table class="tbl"><tbody>';
  html += '<tr><th>From</th><td>' + esc(em.from || '-') + (/(^|[<\\s"])(no[-_.]?reply|do[-_.]?not[-_.]?reply)@/i.test(em.from || '') ? ' <b>(no-reply: a spam signal)</b>' : '') + '</td></tr>';
  html += '<tr><th>Replies go to</th><td>' + esc(em.replyTo || em.from || '-') + '</td></tr>';
  html += '<tr><th>Last accepted</th><td>' + (em.lastSentAt ? esc(new Date(em.lastSentAt).toLocaleString()) : 'not since the last deploy') + '</td></tr>';
  html += '<tr><th>Last one that did not go</th><td>' + (em.lastErrorAt ? esc(new Date(em.lastErrorAt).toLocaleString()) : 'none since the last deploy') + '</td></tr>';
  if (em.lastError) html += '<tr><th>What the provider said</th><td><code>' + esc(em.lastError) + '</code></td></tr>';
  html += '</tbody></table>';
  html += '<h2 class="sec">Send a test</h2>';
  html += '<p class="note">One real message, and the provider&#39;s own answer. If it is accepted but never arrives, the problem is after the hand-off: SPF/DKIM records, or the recipient&#39;s spam filter.</p>';
  html += '<p><input id="em-to" type="email" placeholder="you@example.com" style="min-width:260px" /> '
        + '<button id="em-send" type="button">Send test</button></p>';
  html += '<p id="em-out" class="note"></p>';
  return html;
}

function wireEmailTest(){
  var btn = el('em-send');
  if (!btn) return;
  btn.addEventListener('click', async function(){
    var to = (el('em-to').value || '').trim();
    var out = el('em-out');
    if (!to){ out.textContent = 'Type an address first.'; return; }
    btn.disabled = true;
    out.textContent = 'Sending...';
    var r = await post('/api/admin/email/test', { to: to });
    btn.disabled = false;
    if (r.ok && r.data && r.data.ok){ out.innerHTML = '<b>Accepted.</b> ' + esc(r.data.note || ''); }
    else { out.innerHTML = '<b class="warn">Refused.</b> <code>' + esc((r.data && r.data.error) || ('HTTP ' + r.status)) + '</code>'; }
    loadAll();
  });
}
`;
