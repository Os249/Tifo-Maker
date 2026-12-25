/** Visitors: how many, where from, what they opened, and the tagged-link builder. */
export const VISITORS = `
/* ---- honest windows ----
   Every panel states the span its data really covers, not the one asked for. */
function spanOf(daily){
  if (!daily || !daily.length) return null;
  var days = daily.map(function(d){ return d.day; }).sort();
  return { first: days[0], last: days[days.length-1], count: days.length };
}
/* "last 30 days" only when the data really reaches back that far. */
function spanLabel(daily, requestedDays){
  var s = spanOf(daily);
  if (!s) return 'no data yet';
  if (s.count >= requestedDays - 1) return 'last ' + requestedDays + ' days';
  return s.count === 1
    ? 'one day of data (' + niceDay(s.first) + ')'
    : s.count + ' days of data (' + niceDay(s.first) + ' to ' + niceDay(s.last) + ')';
}
/* True when a panel is showing less history than the picker implies, which is
   the case worth calling out rather than hiding. */
function isShortSpan(daily, requestedDays){
  var s = spanOf(daily);
  return !!s && s.count < requestedDays - 1;
}

var SOURCE_LABEL = {
  search:'Search engines', social:'Social media', ai:'AI assistants',
  referral:'Other websites', campaign:'Your tagged links', shared:'Shared by visitors', direct:'Direct / QR / app', internal:'Internal'
};


function trafficSection(tr, days){
  // The span comes from the data, not the picker: the visits table began on 9
  // Sept, so "last 30 days" over three days of rows invited a month-sized
  // reading of a three-day number.
  var label = (tr && tr.daily) ? spanLabel(tr.daily, days) : 'last ' + days + ' days';
  var short = (tr && tr.daily) ? isShortSpan(tr.daily, days) : false;
  var html = '<h2 class="sec">Where visitors come from <span class="hint">' + esc(label)
    + ' · measured server-side, counts everyone' + (short ? ' · all the history there is' : '') + '</span></h2>';

  if (!tr || !tr.enabled){
    return html + '<div class="callout"><b>Traffic sources are not enabled yet.</b> Deploy this build with a DATABASE_URL set and the <code>visits</code> table is created automatically on boot. Data starts appearing within minutes of the first page view.</div>';
  }
  var t = tr.totals || { visits:0, visitors:0, botVisits:0 };
  if (!t.visits){
    html += '<div class="callout"><b>No page views recorded yet.</b> This starts collecting the moment the new build is live. If the site has been up for a while and this stays empty, check that the server booted without a <code>visits init failed</code> error in the logs.</div>';
    return html;
  }

  // Only what the strip does not already say. Page views per visitor is the one
  // number neither shows on its own, and it is the useful one: it separates
  // "people arrive and leave" from "people arrive and look around".
  var perVisitor = t.visitors ? Math.round((t.visits / t.visitors) * 10) / 10 : 0;
  // Days that read too low are said beside the number, and no ratio is made of them.
  var low = lowDays('visitors', days);
  html += '<div class="grid">';
  html += stat(t.visitors, plural(t.visitors, 'visitor', 'visitors'), 'Visitors', low ? 'too low: people were not told apart well on ' + (low >= days ? 'these days' : fmt(low) + ' of these days') : 'each counted once a day, the days added up',
    'A visitor is one device on one day. Nobody is followed from day to day, so someone who comes on three days counts three times. If the server restarts during a day, the same person can count twice that day.');
  html += stat(t.visits, plural(t.visits, 'page view', 'page views'), 'Page views', 'every page opened, moving around the site included', 'Bots are left out.');
  html += low ? '' : stat(perVisitor, 'pages', 'Pages per visitor', 'page views divided by visitors', '');
  html += stat(t.botVisits, plural(t.botVisits, 'request', 'requests'), 'From bots', 'left out of every number on this screen', 'The numbers on What they do come from the browser instead and have no bot filter.');
  html += '</div>';

  html += '<div class="grid two">';
  html += dayChart(['visitors'], days);
  html += dayChart(['views', 'bots'], days, { title: 'Page views and bot requests', note: 'every request for a page, by people and by bots; press a bar to open its day' });
  html += '</div>';
  html += '<div class="grid two">';
  html += barList('Where page views came from', 'page views; Internal is someone moving from one page of the site to another', tr.sources, SOURCE_LABEL);
  html += barList('Referrers', 'page views by the site or search engine that sent them, the top 15', tr.referrers);
  html += barList('Pages viewed', 'page views by page, the top 15', tr.pages);
  html += '</div>';

  // Countries only fills in behind an edge that sets CF-IPCountry. Rather than
  // hold a full column open to say "nothing recorded yet" forever, it appears
  // when there is something in it and becomes one line of prose when there is
  // not - language is a decent stand-in for reach in the meantime.
  var hasCountries = tr.countries && tr.countries.length;
  html += '<div class="grid ' + (hasCountries ? 'three' : 'two') + '">';
  if (hasCountries) html += barList('Countries', 'from the edge network', tr.countries.map(function(c){ return { key: countryName(c.key), visits: c.visits }; }));
  html += barList('Languages', 'the language of their browser', tr.languages.map(function(c){ return { key: languageName(c.key), visits: c.visits }; }));
  html += barList('Devices', '', tr.devices, DEVICE_LABEL);
  html += '</div>';
  if (!hasCountries){
    html += '<p class="note">Country data needs an edge that sets <code>CF-IPCountry</code>. Putting Cloudflare in front turns it on and costs nothing; see <code>CLOUDFLARE.md</code>.</p>';
  }

  html += '<div class="grid two">';
  html += barList('Browsers & in-app webviews', 'a TikTok or Instagram webview here means the link was opened inside that app', tr.browsers);
  html += barList('Your tagged links', 'platform / name, from links made with the builder below', tr.campaigns);
  html += '</div>';
  html += '<div class="grid two">';
  html += barList('Shared by visitors', 'links passed on from the share buttons on the site, by platform (WhatsApp included)', tr.shared || [], SHARE_PLATFORM_LABEL);
  html += linkBuilderCard();
  html += '</div>';

  html += '<div class="callout ok"><b>How this is measured.</b> Recorded on the server, after each page is sent, so it counts every visitor rather than only those who accept analytics. No cookie is set. Your IP address is never stored: it is hashed once in memory with a secret that is regenerated every day and never written to disk, so visitors cannot be identified or followed from one day to the next. The price of that: the secret is also new after a restart, so a deploy in the middle of a day can count that day\\'s earlier visitors a second time. Lists by source, page or country show page views only, because visitors cannot be counted per list beyond the last two days. Referring URLs are reduced to a hostname before storage.</div>';
  return html;
}

function trafficTab(){ return trafficSection(DATA.tr, DATA.days); }

/* ---------- link builder ----------

   Tagged links, so a post shows up by name under "Your tagged links" instead of
   disappearing into "Social media" (or, from WhatsApp, "Direct"). Built on this
   page only: nothing is sent anywhere, and the last few are kept in this
   browser so a link used in a bio can be found again. */
var SHARE_PLATFORM_LABEL = { x:'X', twitter:'X', whatsapp:'WhatsApp', telegram:'Telegram', facebook:'Facebook', reddit:'Reddit',
  email:'Email', instagram:'Instagram', tiktok:'TikTok', discord:'Discord', snapchat:'Snapchat', copy:'Copied link', webshare:'Phone share sheet', qr:'QR code', link:'Link' };
var LB_PLATFORMS = [['x','X'],['tiktok','TikTok'],['instagram','Instagram'],['snapchat','Snapchat'],['youtube','YouTube'],['whatsapp','WhatsApp'],['telegram','Telegram'],['reddit','Reddit'],['discord','Discord']];
var LB_SPOTS = [['post','A post'],['bio','Profile bio'],['story','Story'],['ad','Paid ad'],['message','Message or group']];
var LB_PAGES = [['/','Home page'],['/projects?new=1','Start designing'],['/community','Community'],['/clubs','For clubs']];
var LB_KEY = 'tifo_admin_links_v1';
function lbSlug(s){ return String(s || '').toLowerCase().trim().replace(/[^a-z0-9\u0600-\u06ff]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }
function lbRecent(){ try { return JSON.parse(localStorage.getItem(LB_KEY) || '[]').slice(0, 8); } catch(e){ return []; } }
function lbOpts(list){ var h=''; for (var i=0;i<list.length;i++) h += '<option value="' + esc(list[i][0]) + '">' + esc(list[i][1]) + '</option>'; return h; }
function buildTaggedLink(base, page, platform, spot, name){
  var u = new URL(page, base);
  u.searchParams.set('utm_source', platform);
  u.searchParams.set('utm_medium', spot);
  var slug = lbSlug(name);
  if (slug) u.searchParams.set('utm_campaign', slug);
  return u.toString();
}
function linkBuilderCard(){
  var recent = lbRecent(), rh = '';
  for (var i=0;i<recent.length;i++){
    rh += '<div class="lb-r"><span class="lb-rn">' + esc(recent[i].label) + '</span><button type="button" class="lb-rc" data-url="' + esc(recent[i].url) + '">Copy</button></div>';
  }
  return '<div class="card" id="link-builder"><p class="lt">Make a tagged link</p>'
    + '<p class="lc">Use it wherever you post. Its visits show up above as <b>platform / name</b>.</p>'
    + '<div class="lb-grid">'
    + '<label>Where<select id="lb-platform">' + lbOpts(LB_PLATFORMS) + '</select></label>'
    + '<label>As<select id="lb-spot">' + lbOpts(LB_SPOTS) + '</select></label>'
    + '<label>Opens<select id="lb-page">' + lbOpts(LB_PAGES) + '<option value="custom">A tifo link&hellip;</option></select></label>'
    + '<label>Name<input id="lb-name" type="text" maxlength="40" placeholder="e.g. reveal-video-1" /></label>'
    + '<label id="lb-custom-wrap" hidden class="lb-wide">Tifo link<input id="lb-custom" type="url" placeholder="https://tifomaker.org/t/..." /></label>'
    + '</div>'
    + '<div class="lb-out"><input id="lb-url" readonly aria-label="Tagged link" /><button type="button" id="lb-copy">Copy</button></div>'
    + '<p class="note" id="lb-msg"></p>'
    + (rh ? '<p class="lt" style="margin-top:12px">Recent links <span class="dim">(this browser)</span></p>' + rh : '')
    + '</div>';
}
function wireLinkBuilder(){
  var root = document.getElementById('link-builder');
  if (!root || root.dataset.wired) return;
  root.dataset.wired = '1';
  var get = function(id){ return document.getElementById(id); };
  var base = location.origin;
  var update = function(){
    var page = get('lb-page').value;
    get('lb-custom-wrap').hidden = page !== 'custom';
    var target = page;
    if (page === 'custom'){
      var raw = String(get('lb-custom').value || '').trim();
      try { var cu = new URL(raw, base); target = cu.origin === base ? cu.pathname + cu.search : '/'; } catch(e){ target = '/'; }
    }
    get('lb-url').value = buildTaggedLink(base, target, get('lb-platform').value, get('lb-spot').value, get('lb-name').value);
  };
  ['lb-platform','lb-spot','lb-page','lb-name','lb-custom'].forEach(function(id){
    get(id).addEventListener('input', update);
    get(id).addEventListener('change', update);
  });
  var copy = async function(url, msg){
    try { await navigator.clipboard.writeText(url); msg.textContent = 'Copied.'; }
    catch(e){ msg.textContent = 'Select the link and copy it.'; }
  };
  get('lb-copy').addEventListener('click', function(){
    var url = get('lb-url').value, msg = get('lb-msg');
    void copy(url, msg);
    var name = lbSlug(get('lb-name').value);
    var label = get('lb-platform').value + ' / ' + (name || '-') + ' (' + get('lb-spot').value + ')';
    var list = lbRecent().filter(function(r){ return r.url !== url; });
    list.unshift({ url: url, label: label });
    try { localStorage.setItem(LB_KEY, JSON.stringify(list.slice(0, 8))); } catch(e){}
  });
  root.querySelectorAll('.lb-rc').forEach(function(b){
    b.addEventListener('click', function(){ void copy(b.getAttribute('data-url'), get('lb-msg')); });
  });
  update();
}
`;
