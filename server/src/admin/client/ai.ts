/** AI: what was asked, what came back, what failed and why, what it cost. */
export const AI = `
/* ---- AI: what people actually did with the designer ----

   Everything here comes from ai_events, not ai_usage. The meter only ever
   knew the current hour, so before this table existed none of these questions
   had an answer: how much has been generated, has anyone hit the cap, how
   often does premium fail, how many people take the free offline designer.  */
function aiTab(){
  var a = DATA.ai;
  if (!a || a.unavailable){
    return '<h2 class="sec">AI requests</h2><div class="card"><p class="empty">AI history is not being recorded on this server.</p></div>';
  }
  var W = a.window || {}, T = a.totals || {};
  var since = a.since ? new Date(a.since) : null;
  var sinceLabel = since ? 'since ' + since.toLocaleDateString() : 'nothing recorded yet';

  var html = '<h2 class="sec">AI requests <span class="hint">last ' + a.days + ' days &middot; requests, not people &middot; totals ' + esc(sinceLabel) + '</span></h2>';
  html += '<p class="lede">Every number here is a count of requests. One person asking five times is five. What each request cost is further down.</p>';

  html += '<div class="grid three">';
  html += stat(W.model, plural(W.model, 'design', 'designs'), 'Designs delivered', fmt(T.model) + ' all time',
    'Requests to the AI designer that came back with a design. It includes designs that arrived without their picture, and runs made with the admin password, which spend nobody\\'s allowance.');
  html += stat(W.quick, plural(W.quick, 'design', 'designs'), 'Made by the quick designer', 'the free engine on the site, no model call', '');
  html += stat(W.cache, plural(W.cache, 'request', 'requests'), 'Answered from the cache', 'free, no model call', '');
  html += stat(W.quota, plural(W.quota, 'request', 'requests'), 'Refused by a limit', fmt(T.quota) + ' all time',
    'Any request turned away because an allowance was used up: the designs of a day or a month, Polish, photo reading, cut-out, review or chat. Each try counts, so one person pressing three times is three.');
  html += stat(W.busy, plural(W.busy, 'request', 'requests'), 'Model busy or failed', 'the reasons are under Why it failed',
    'The model did not answer, or answered with something unusable. A refusal by the provider\\'s own safety filter is counted here too.');
  html += stat(W.blocked, plural(W.blocked, 'request', 'requests'), 'Stopped by our prompt check', fmt(T.blocked) + ' all time', 'Our own screen of the prompt, before any model is called.');
  html += '</div>';

  html += textModelsSection(a.text);
  html += aiReliabilitySection(a);
  html += aiCostSection(a);
  html += picturesSection(a.pictures);

  /* The question that started this: has anyone actually been turned away? */
  html += '<h2 class="sec">Who has been refused by a limit <span class="hint">all time, not the period &middot; the 20 refused most</span></h2>';
  if (!a.hitCap || !a.hitCap.length){
    html += '<div class="card"><p class="empty">Nobody has been refused by a limit yet.</p>'
         +  '<p class="note">With Pro on, a free account has a daily and a monthly allowance of AI designs, and Pro has its own month. A refusal by any of them would be listed here.</p></div>';
  } else {
    html += tableCard(['Account','Times refused','Last time'], a.hitCap,
      [function(d){ return d.username; }, function(d){ return d.times; }, function(d){ return new Date(d.last).toLocaleString(); }]);
  }

  html += aiFailuresSection(a);

  html += '<h2 class="sec">Per day <span class="hint">last ' + a.days + ' days</span></h2>';
  html += '<div class="grid two">';
  html += dayChart(['aiDesigns'], a.days) + dayChart(['aiQuick'], a.days) + dayChart(['aiFailed'], a.days) + dayChart(['aiRefused'], a.days);
  html += '</div>';

  html += '<h2 class="sec">Who uses it <span class="hint">last ' + a.days + ' days &middot; the 20 with the most designs</span></h2>';
  html += tableCard(['Account','Designs delivered','Quick designer','Refused by a limit','Last request of any kind'], a.topUsers,
    [function(d){ return d.username; }, function(d){ return d.model; }, function(d){ return d.quick; },
     function(d){ return d.quota; }, function(d){ return new Date(d.last).toLocaleDateString(); }]);

  var modes = a.modes || { std:0, super:0, polish:0, photo:0, cutout:0, critique:0, chat:0 };
  html += '<h2 class="sec">Reference</h2><div class="grid">';
  html += stat(modes.super, plural(modes.super, 'request', 'requests'), 'Asked for the whole stadium', 'any outcome, in the period', 'Requests marked Super. Since 29 Oct 2026 both marks go through the same designer; the mark only says what was asked for.');
  html += stat(modes.std, plural(modes.std, 'request', 'requests'), 'Asked for one design', 'any outcome, in the period', 'Requests marked Standard.');
  html += stat(a.meteredAccounts, plural(a.meteredAccounts, 'account', 'accounts'), 'On the old hourly meter', 'all time; not growing while Pro is on', 'Accounts that used the hourly meter from before Pro. Accounts on the new daily and monthly allowances never get counted here.');
  html += stat(W.all, plural(W.all, 'request', 'requests'), 'All AI requests', fmt(T.all) + ' all time', 'Every recorded request of every kind and outcome. The six figures at the top do not add up to this: Polish, photo reading, cut-out, review and chat are only in this one.');
  html += '</div>';
  html += '<p class="note">Prompt text is deliberately not stored \u2014 only what happened to each request. The outcome is what pricing and capacity need; the text is the part that would put this table at odds with the privacy page.</p>';
  return html;
}


/* ---- which models answer ----

   Claude first and Gemini behind it (October 2026). The one thing worth
   shouting about is Claude being paused: its key refused, or the month's API
   credit spent, so Gemini is answering everything until the pause ends. */
var PROVIDER_NAME = { anthropic: 'Claude', gemini: 'Gemini', openai: 'OpenAI', none: 'none' };
function textModelsSection(t){
  if (!t || !t.main || t.main === 'none') return '';
  var main = PROVIDER_NAME[t.main] || t.main;
  var html = '<h2 class="sec">Text models <span class="hint">who writes the designs</span></h2>';
  html += '<div class="card"><div class="posture-row"><div>' + picChip(t.paused ? 'bad' : 'good', t.paused ? 'paused' : 'first') + '</div><div><b>' + esc(main) + '</b> <span class="dim">main</span></div>'
    + '<div class="pd">Standard designs and the copywriter: <b>' + esc(t.models.fast) + '</b> &middot; Super, Polish and photos: <b>' + esc(t.models.premium) + '</b></div></div>';
  if (t.backup){
    var b = t.backupModels || {};
    html += '<div class="posture-row"><div>' + picChip('info', 'backup') + '</div><div><b>' + esc(PROVIDER_NAME[t.backup] || t.backup) + '</b> <span class="dim">when ' + esc(main) + ' cannot</span></div>'
      + '<div class="pd">' + esc(b.fast || '') + ' &middot; ' + esc(b.premium || '') + (b.fallback ? ', then ' + esc(b.fallback) : '') + '</div></div>';
  }
  html += '</div>';
  if (t.paused){
    html += '<div class="callout bad"><b>' + esc(PROVIDER_NAME[t.paused.provider] || t.paused.provider) + ' is paused until ' + esc(new Date(t.paused.until).toLocaleTimeString()) + '</b>'
      + (t.backup ? ', and ' + esc(PROVIDER_NAME[t.backup] || t.backup) + ' is writing every design meanwhile' : '') + '. It answered: <span class="dim">' + esc(t.paused.why) + '</span>'
      + (/credit|usage limit/i.test(t.paused.why) ? ' The month&#39;s Claude API credit is spent; the next one arrives with the Max plan&#39;s renewal.' : '') + '</div>';
  } else if (!t.backup && t.main !== 'gemini'){
    html += '<p class="note">No backup: when ' + esc(main) + ' is busy or out of credit, premium designs end &ldquo;busy&rdquo;. Set GEMINI_API_KEY (Google&#39;s free tier is enough).</p>';
  }
  return html;
}

/* ---- how often each mode delivers ----

   "Model busy or failed" above is every mode together, and Super, Standard,
   Polish and photo reading fail for different reasons at very different rates.
   Polish and photo successes are recorded from October 2026; before that only
   their failures were, so their early rates read as 0%. */
function aiReliabilitySection(a){
  var mo = a.modeOutcomes, c = a.cost || {};
  if (!mo) return '';
  var lat = c.latencyMs || {}, by = c.byMode || {};
  var rows = [];
  var order = ['super', 'std', 'critique', 'chat', 'polish', 'photo', 'cutout'];
  for (var i = 0; i < order.length; i++){
    var m = order[i], o = mo[m] || {};
    var limited = o.limited || 0;
    var failed = Math.max(0, (o.busy || 0) - limited);
    var asked = (o.model || 0) + failed;
    if (!o.all) continue;
    rows.push({ mode: MODE_LABEL[m] || m, all: o.all, model: o.model || 0, busy: failed, limited: limited,
      rate: asked ? pct(o.model || 0, asked) : '—',
      wait: lat[m] == null ? '—' : (Math.round(lat[m] / 100) / 10) + ' s',
      each: by[m] && by[m].perDelivered != null ? usd(by[m].perDelivered) : '—' });
  }
  if (!rows.length) return '';
  var html = '<h2 class="sec">How often each mode delivers <span class="hint">last ' + a.days + ' days</span></h2>';
  html += tableCard(['Mode','Requests','Delivered','Busy or failed','Our limits','Success','Average wait','Cost each'], rows,
    [function(d){ return d.mode; }, function(d){ return d.all; }, function(d){ return d.model; }, function(d){ return d.busy; },
     function(d){ return d.limited; }, function(d){ return d.rate; }, function(d){ return d.wait; }, function(d){ return d.each; }]);
  html += '<p class="note">Success is delivered ÷ (delivered + busy or failed). <b>Our limits</b> are requests our own rules turned away before any model was asked (the daily AI budget, an account&#39;s daily Polish or photo share, no provider set) and are left out of it. A request answered by the fallback model counts as delivered; the model table below says how many were.</p>';
  return html;
}

/* ---- what the AI cost ----

   Every request since the October 2026 release carries the provider's own
   token counts and the model that answered; before, every cost figure was an
   estimate from prompt sizes. Prices are LIST prices (paid tier, aiPricing.ts):
   a project on Google's free tier pays nothing, so these say what the same
   traffic costs once billing is on. Thinking is billed as output. */
function usd(n){
  n = Number(n) || 0;
  if (n === 0) return '$0';
  if (n < 0.01) return '$' + n.toFixed(4);
  if (n < 10) return '$' + n.toFixed(3);
  return '$' + n.toFixed(2);
}
function aiCostSection(a){
  var c = a.cost;
  var html = '<h2 class="sec">What it cost <span class="hint">last ' + a.days + ' days &middot; list prices</span></h2>';
  if (!c || !c.measured){
    return html + '<div class="card"><p class="empty">No measured requests yet.</p>'
      + '<p class="note">Token counts are recorded from this release on; older requests carry none.</p></div>';
  }
  var t = c.tokens || { in: 0, out: 0, thought: 0, cached: 0 }, by = c.byMode || {};
  html += '<div class="grid">';
  html += kpi('Estimated spend', usd(c.usd), c.unpriced ? fmt(c.unpriced) + (c.unpriced === 1 ? ' request had' : ' requests had') + ' no price' : fmt(c.measured) + ' measured requests', true);
  html += kpi('Per Super design', by['super'] && by['super'].perDelivered != null ? usd(by['super'].perDelivered) : '—', fmt(by['super'] ? by['super'].delivered : 0) + ' delivered', true);
  html += kpi('Per Standard design', by.std && by.std.perDelivered != null ? usd(by.std.perDelivered) : '—', fmt(by.std ? by.std.delivered : 0) + ' delivered', true);
  html += kpi('Thinking', pct(t.thought, t.thought + t.out), 'of output tokens: ' + fmt(t.thought) + ' thinking, ' + fmt(t.out) + ' answer', true);
  html += kpi('Pictures', c.pictures, 'delivered with designs', true);
  html += kpi('Input tokens', t.in, fmt(t.cached) + ' served from cache', true);
  html += '</div>';
  if (c.models && c.models.length){
    html += '<h3 class="sub">Which model answered <span class="hint">delivered results &middot; a fallback model shows up here</span></h3>';
    html += tableCard(['Model','Delivered','Spend'], c.models,
      [function(d){ return d.model; }, function(d){ return d.requests; }, function(d){ return d.usd == null ? 'no price' : usd(d.usd); }]);
  }
  html += '<h3 class="sub">Spend per day</h3>' + dayChart(['aiCost'], a.days);
  html += '<p class="note">Measured since ' + esc(c.measuredSince ? new Date(c.measuredSince).toLocaleDateString() : '—')
    + '. Cost each = all spend in a mode, failed calls included, divided by what it delivered (results with no price left out). Prices change: 3.6 Flash doubles on 1 January 2027, and each request keeps the price it ran at. A call that timed out is counted as $0: no token counts come back for it, though it may still be billed. Claude&#39;s share is paid from the Max plan&#39;s monthly API credit, not in cash, and Claude does not report its thinking apart from the answer.</p>';
  return html;
}

/* ---- why the AI failed ----

   The editor now tells a person only what they can act on ("the AI is busy,
   try again in a minute"). Everything else lands here: the precise reason, what
   to do about it, the account that hit it and what the provider actually said
   (credential-shaped text masked on the server). Categories come from
   server/src/aiFailure.ts. */
var REASON_INFO = {
  overloaded:      ['Provider overloaded', 'The model provider is short of capacity (HTTP 503, "high demand"). The fallback model (AI_MODEL_FALLBACK) is asked next, so a row here means it failed too. If it keeps happening, point AI_MODEL_PREMIUM / AI_MODEL_FAST at a less busy model.'],
  rate_limited:    ['Rate limit or quota', 'Our API key hit the provider&#39;s quota (HTTP 429), or the month&#39;s Claude API credit is spent (it comes back with the Max plan&#39;s renewal), and the backup could not answer either. On Google&#39;s free tier the Flash models allow only 20 requests a day.'],
  budget:          ['Daily budget spent', 'Our own AI_DAILY_BUDGET breaker tripped. Raise it, or wait for 00:00 UTC.'],
  timeout:         ['Timed out', 'No answer inside AI_TIMEOUT_MS / AI_TIMEOUT_PREMIUM_MS. Raise the limit or use a faster model.'],
  network:         ['Could not reach the provider', 'The server&#39;s request never got an answer: DNS, egress or an outage.'],
  auth:            ['Key refused', 'HTTP 401/403: the API key is wrong, expired, or has no access to this model.'],
  model_not_found: ['Model not found', 'HTTP 404: the model id in AI_MODEL_* does not exist (or was retired). Fix the env var.'],
  bad_request:     ['Request refused', 'HTTP 400: the provider rejected the request itself. The detail says which field.'],
  safety:          ['Provider safety filter', 'The model refused the brief or its own answer. Usually a name or phrase in the brief.'],
  prompt_screen:   ['Blocked by our prompt screen', 'promptSafety.ts refused the brief before any model saw it. The detail names the list that matched.'],
  truncated:       ['Answer cut off', 'The model ran out of output tokens mid-design. Raise AI_MAX_OUTPUT_TOKENS.'],
  bad_output:      ['Unreadable answer', 'The model replied, but not with JSON we could read.'],
  invalid_design:  ['Design failed validation', 'JSON arrived but the spec validator rejected it. The detail lists the first problems.'],
  picture_failed:  ['Picture not generated', 'The design was delivered without its picture and was not charged. Every picture provider was tried (main, then backup) and none delivered. The Pictures section above says which one is failing and why.'],
  no_provider:     ['No AI provider configured', 'Set GEMINI_API_KEY, ANTHROPIC_API_KEY or OPENAI_API_KEY on the server.'],
  upstream_error:  ['Provider error', 'The provider answered with a server error (5xx).'],
  unknown:         ['Unclassified', 'Read the detail; if it recurs, it deserves its own category in aiFailure.ts.']
};
var MODE_LABEL = { std:'Premium', 'super':'Super AI', polish:'Polish', photo:'Photo reading', cutout:'Smart cut-out', critique:'Critique', chat:'Critique chat' };
function reasonLabel(r){ return (REASON_INFO[r] || [labelize(r)])[0]; }

function aiFailuresSection(a){
  var fails = a.failures || [], recent = a.recentFailures || [];
  var html = '<h2 class="sec">Why it failed <span class="hint">last ' + a.days + ' days</span></h2>';
  if (!fails.length){
    return html + '<div class="card"><p class="empty">No failures recorded in this window.</p>'
      + '<p class="note">Reasons are recorded from this release on; older "busy" rows above have no reason attached.</p></div>';
  }
  html += '<div class="card">';
  for (var i = 0; i < fails.length; i++){
    var f = fails[i], info = REASON_INFO[f.reason] || [labelize(f.reason), ''];
    html += '<div class="why"><div class="wl">' + esc(info[0]) + '</div><div class="wf">' + info[1] + '</div>'
      + '<div class="wn">' + fmt(f.count) + '<span>last ' + esc(timeAgo(f.last)) + '</span></div></div>';
  }
  html += '</div>';
  html += '<h3 class="sub">Recent failures <span class="hint">newest first &middot; up to 50</span></h3>';
  html += '<div class="card scroll"><table><thead><tr><th>When</th><th class="name">Account</th><th>Mode</th><th>Reason</th><th>What the provider said</th></tr></thead><tbody>';
  for (var j = 0; j < recent.length; j++){
    var r = recent[j];
    html += '<tr><td class="when" title="' + esc(new Date(r.at).toLocaleString()) + '">' + esc(timeAgo(r.at)) + '</td>'
      + '<td class="name" title="' + esc(r.username) + '">' + esc(r.username) + (r.via === 'password' && r.username.indexOf('admin password') !== 0 ? '<span class="via">admin password</span>' : '') + '</td>'
      + '<td>' + esc(MODE_LABEL[r.mode] || r.mode) + '</td>'
      + '<td>' + esc(reasonLabel(r.reason)) + '</td>'
      + '<td class="detail">' + esc(r.detail || '—') + '</td></tr>';
  }
  html += '</tbody></table></div>';
  html += '<p class="note">People only ever see a short, translated sentence (busy, resting, too slow, declined, incomplete, unavailable) with a way forward. The provider&#39;s text is kept here and never sent to the editor. Prompts are still not stored.</p>';
  return html;
}

/* ---- pictures: which provider is making them, and is it working ----

   Live state since the last restart (server/src/imageHealth.ts), not history.
   Built after the Pollinations credit ran out on 28 Sep 2026 and every Super AI
   design shipped with a bare stand for a day before anyone noticed. */
var PIC_KIND = { credit:'out of credit', auth:'key refused', rate:'rate limited', down:'not answering', refused:'refused the prompt', other:'failed' };
function picChip(cls, word){ return '<span class="st ' + cls + '">' + esc(word) + '</span>'; }
function inMinutes(iso){
  var m = Math.max(1, Math.round((new Date(iso).getTime() - Date.now())/60000));
  return m + ' min';
}
function picturesSection(p){
  if (!p) return '';
  var list = p.providers || [];
  var html = '<h2 class="sec">Pictures <span class="hint">since the server started ' + esc(timeAgo(p.since)) + '</span></h2>';
  if (!list.length){
    return html + '<div class="card"><p class="empty">No picture provider has a key, so AI designs arrive without pictures.</p>'
      + '<p class="note">Set AI_POLLINATIONS_KEY (from enter.pollinations.ai) or GEMINI_API_KEY in Railway.</p></div>';
  }
  var mainRow = null, backupRow = null, backups = p.backups || (p.backup ? [p.backup] : []);
  html += '<div class="card">';
  for (var i = 0; i < list.length; i++){
    var r = list[i], chip, bits = [];
    if (r.provider === p.main) mainRow = r;
    /* The backup that matters is the first one still working. */
    if (backups.indexOf(r.provider) >= 0 && (!backupRow || (backupRow.pausedUntil && !r.pausedUntil))) backupRow = r;
    var lastFailAt = r.lastFailure ? new Date(r.lastFailure.at).getTime() : 0;
    var lastOkAt = r.lastOk ? new Date(r.lastOk).getTime() : 0;
    if (r.pausedUntil) chip = picChip('bad', 'paused');
    else if (lastFailAt && lastFailAt > lastOkAt) chip = picChip('warn', 'failing');
    else if (lastOkAt) chip = picChip('good', 'working');
    else chip = picChip('info', 'not used yet');
    bits.push(fmt(r.delivered) + ' delivered, ' + fmt(r.failed) + ' failed');
    if (r.pausedUntil) bits.push('<b>' + esc(PIC_KIND[r.pausedFor] || 'paused') + '</b>: skipped while the other provider works, tried again in ' + esc(inMinutes(r.pausedUntil)));
    if (r.lastFailure) bits.push('last problem ' + esc(timeAgo(r.lastFailure.at)) + ': ' + esc(PIC_KIND[r.lastFailure.kind] || r.lastFailure.kind)
      + (r.lastFailure.detail ? ' <span class="dim">(' + esc(r.lastFailure.detail) + ')</span>' : ''));
    var role = r.provider === p.main ? 'main' : (backups.indexOf(r.provider) >= 0 ? 'backup' : 'not in use');
    html += '<div class="posture-row"><div>' + chip + '</div><div><b>' + esc(r.label) + '</b> <span class="dim">' + role + '</span></div><div class="pd">' + bits.join(' &middot; ') + '</div></div>';
  }
  html += '</div>';

  if (mainRow && mainRow.pausedUntil){
    html += backupRow && !backupRow.pausedUntil
      ? '<div class="callout"><b>' + esc(backupRow.label) + ' is making the pictures</b> because ' + esc(mainRow.label) + ' is ' + esc(PIC_KIND[mainRow.pausedFor] || 'paused') + '. People are not affected' + (backupRow.provider === 'gemini' ? ', but Gemini pictures cost more.' : backupRow.provider === 'cloudflare' ? ' (free for about 170 pictures a day).' : '.') + '</div>'
      : '<div class="callout bad"><b>No provider can make pictures right now.</b> ' + esc(mainRow.label) + ' is ' + esc(PIC_KIND[mainRow.pausedFor] || 'paused') + (backupRow ? ' and the backup is failing too' : ' and there is no backup') + '. AI designs arrive without their picture (and are not charged).</div>';
  }
  if (!p.backup){
    html += '<p class="note">No backup provider: when ' + esc(mainRow ? mainRow.label : 'the main provider') + ' fails, pictures are lost. Set AI_CLOUDFLARE_ACCOUNT_ID and AI_CLOUDFLARE_API_TOKEN for a free backup, about 170 pictures a day (AI_IMAGE_FALLBACK=none turns backups off).</p>';
  }
  var sums = [];
  sums.push(fmt(p.servedByBackup) + ' picture' + (p.servedByBackup === 1 ? '' : 's') + ' made by the backup');
  sums.push(fmt(p.failedEverywhere) + ' lost (no provider delivered)');
  html += '<p class="note">' + sums.join(' &middot; ') + '. '
    + (p.alerts && p.alerts.to
      ? 'Problems are emailed to ' + esc(p.alerts.to) + ': when a provider runs out of credit or its key is refused, and when pictures fail everywhere.'
      : '<b>Nobody is emailed about picture problems.</b> Set AI_ALERT_TO (or SECURITY_ALERT_TO) in Railway.')
    + '</p>';
  var sent = (p.alerts && p.alerts.sent) || [];
  if (sent.length){
    html += '<h3 class="sub">Picture alerts <span class="hint">newest first &middot; since the server started</span></h3>';
    html += tableCard(['When','Alert','Emailed'], sent,
      [function(d){ return timeAgo(d.at); }, function(d){ return d.subject; }, function(d){ return d.delivered ? 'yes' : (d.error || 'sending'); }]);
  }
  return html;
}
`;
