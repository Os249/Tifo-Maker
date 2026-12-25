/**
 * Days: a calendar to press, one day in full, and the month as a table.
 *
 * Everything reads the answers of server/src/dayStats.ts:
 *   /api/admin/days?from&to   a row of figures per day (kept in DAYS)
 *   /api/admin/day?day        one day with its hours, sources and pages (DAY_CACHE)
 * The figures, their names and how each is counted come with the answer, so a
 * new one on the server shows here by itself. null is "not recorded", never 0.
 */
export const DAYS_VIEW = `
/* How much is read when the dashboard opens: what page views are kept for. */
var DAYS_LOADED = 180;
var DAYS = { rows:{}, metrics:[], by:{}, since:{}, gaps:[], tooLow:null, unreadable:[], today:'', first:'', error:0 };
var DAY = { sel:'', month:'', metric:'visitors' };
var DAY_CACHE = {};
var GROUPS = [
  ['people', 'Visitors and bots'], ['accounts', 'Accounts'], ['making', 'What people made'], ['money', 'Pro and money'],
  ['ai', 'AI'], ['inbox', 'Sent to you'], ['health', 'Health of the site']
];
var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function daysTake(r){
  if (!r.ok || !r.data){
    DAYS.error = r.status || 'no answer';
    if (!DAYS.today) DAYS.today = riyadhDay(Date.now());
    return;
  }
  var a = r.data, i;
  DAYS.error = 0;
  DAYS.today = a.today;
  DAYS.metrics = a.metrics;
  DAYS.since = a.since;
  DAYS.unreadable = a.unreadable || [];
  DAYS.tooLow = a.tooLow || null;
  DAYS.by = {};
  for (i = 0; i < a.metrics.length; i++) DAYS.by[a.metrics[i].key] = a.metrics[i];
  for (i = 0; i < a.days.length; i++) DAYS.rows[a.days[i].day] = a.days[i];
  if (!DAYS.first || a.from < DAYS.first) DAYS.first = a.from;
  var seen = {}, all = DAYS.gaps.concat(a.gaps);
  DAYS.gaps = all.filter(function(g){ var k = g.from + g.to; if (seen[k]) return false; seen[k] = 1; return true; });
}
/* The first day anything at all was recorded. */
function firstDay(){
  var first = '';
  for (var k in DAYS.since) if (DAYS.since[k]){ var d = riyadhDay(Date.parse(DAYS.since[k])); if (!first || d < first) first = d; }
  return first || DAYS.first || DAYS.today;
}
function figure(day, key){ var r = DAYS.rows[day]; return r && r.figures[key] !== undefined ? r.figures[key] : null; }
function sayFigure(key, v){
  if (v === null || v === undefined) return 'not recorded';
  var m = DAYS.by[key] || {};
  return m.format === 'sar' ? 'SAR ' + fmt(v) : m.format === 'usd' ? usd(v) : fmt(v);
}
/* A mean, without the tenths that mean nothing on a big number. */
function sayUsual(key, u){ var m = DAYS.by[key] || {}; return sayFigure(key, u >= 10 && m.format !== 'usd' ? Math.round(u) : u); }
/* Some days read too low for a reason the server gives (TOO_LOW): "about 42". */
function lowOn(day, key){ var r = DAYS.rows[day]; return !!(r && r.low && r.low.indexOf(key) >= 0); }
function sayOn(day, key){ return (lowOn(day, key) ? 'about ' : '') + sayFigure(key, figure(day, key)); }
function lowDays(key, n){ var c = 0; for (var i = 0; i < n; i++) if (lowOn(dayAdd(DAYS.today, -i), key)) c++; return c; }
function unitOf(key, v){ var m = DAYS.by[key]; return m && m.unit[0] ? ' ' + (Number(v) === 1 ? m.unit[0] : m.unit[1]) : ''; }
/* A usual day: the mean of the whole days among the seven before. The server
   answers the same for one day; this is for days that are only in the list. */
function usualOf(day, key){
  var had = [], low = lowOn(day, key);
  for (var i = 1; i <= 7; i++){
    var r = DAYS.rows[dayAdd(day, -i)];
    if (lowOn(dayAdd(day, -i), key) !== low) continue;
    if (r && !r.partial && !r.gap && r.figures[key] !== null && r.figures[key] !== undefined) had.push(r.figures[key]);
  }
  if (had.length < 3) return null;
  return Math.round(had.reduce(function(a, b){ return a + b; }, 0) / had.length * 10) / 10;
}

/* Bars over the last n days. One figure is in words of its own; two or more
   are stacked, so only give it figures that add up. */
function dayChart(keys, n, o){
  o = o || {};
  var cols = [], total = 0, best = null, missing = 0, low = lowDays(keys[0], n);
  for (var i = n - 1; i >= 0; i--){
    var day = dayAdd(DAYS.today, -i), row = DAYS.rows[day], vals = keys.map(function(k){ return figure(day, k); });
    var none = vals.every(function(v){ return v === null; }), sumv = 0;
    for (var k = 0; k < vals.length; k++) sumv += Number(vals[k]) || 0;
    if (none) missing++;
    total += sumv;
    if (!best || sumv > best.v) best = { v: sumv, day: day };
    cols.push({ label: niceDay(day), name: longDay(day), day: day, values: none ? null : vals,
      extra: day === DAYS.today ? 'so far' : lowOn(day, keys[0]) ? 'read too low' : row && row.gap ? 'part of this day was not recorded' : '' });
  }
  var m = DAYS.by[keys[0]] || { label: labelize(keys[0]), unit: ['', ''] };
  var note = o.note || (sayFigure(keys[0], Math.round(total * 100) / 100) + ' in ' + n + ' days' + (best && best.v ? ', the most on ' + niceDay(best.day) + ' (' + sayFigure(keys[0], best.v) + ')' : '')
    + (missing ? '; ' + fmt(missing) + plural(missing, ' day', ' days') + ' not recorded' : ''));
  if (low) note += '. ' + (low === n ? 'All of them read' : fmt(low) + plural(low, ' day reads', ' days read')) + ' too low; press one to see why';
  return chart({ title: (o.title || m.label) + ' per day', note: note, cols: cols, say: function(v){ return sayFigure(keys[0], v); },
    fraction: m.format === 'usd',
    axis: m.format === 'usd' ? function(v){ return '$' + (Math.round(v * 100) / 100); } : null,
    series: keys.map(function(k){ var d = DAYS.by[k] || m; return { name: d.label, unit: function(v){ return d.unit[Number(v) === 1 ? 0 : 1]; } }; }),
    empty: missing === n ? 'Not recorded.' : 'Nothing in these ' + n + ' days.' });
}

/* A headline figure of one day: what it was, and what a usual day is. */
function heroCard(key, day, o){
  var m = DAYS.by[key] || { label: labelize(key), unit: ['', ''] }, v = figure(day, key), u = usualOf(day, key), now = day === DAYS.today;
  var sub = '';
  if (v === null) sub = now && m.utcDay && DAYS.rows[day] ? 'counted from 3 AM' : '';
  else if (now) sub = 'so far' + (u !== null ? '. A usual day: ' + sayUsual(key, u) : '');
  else if (u !== null) sub = compare(v, u, key);
  var html = '<span class="hl">' + esc(m.label) + '</span><span class="hv' + (v === null ? ' none' : '') + '">' + esc(sayOn(day, key)) + '</span>'
    + '<span class="hs">' + (now || v === null ? esc(sub) : sub) + '</span>';
  if (lowOn(day, key)) html += '<span class="hs">the real number is higher</span>';
  if (o && o.spark){
    var max = 0, vals = [], i;
    for (i = 13; i >= 0; i--){ var x = figure(dayAdd(day, -i), key); vals.push(x); max = Math.max(max, Number(x) || 0); }
    html += '<span class="spark" aria-hidden="true">';
    for (i = 0; i < vals.length; i++) html += '<i class="' + (vals[i] === null ? 'nil' : i === 13 ? 'now' : '') + '"' + (vals[i] === null ? '' : ' style="height:' + (max ? Math.max(6, vals[i] / max * 100) : 6).toFixed(0) + '%"') + '></i>';
    html += '</span>';
  }
  return o && o.go ? '<button type="button" class="hero" data-metric="' + esc(key) + '" title="Open the calendar">' + html + '</button>' : '<div class="hero">' + html + '</div>';
}
/* "12% more than a usual day (42)". A small number gets no percent: two in
   place of one is not "100% more" in any way that helps. */
function compare(v, u, key){
  var say = esc(sayUsual(key, u)), diff = v - u;
  if (Math.abs(diff) < Math.max(1, u * 0.05)) return 'about a usual day (' + say + ')';
  var word = u >= 10 ? Math.round(Math.abs(diff) / u * 100) + '% ' : '';
  return '<span class="' + (key === 'bots' ? '' : diff > 0 ? 'up' : 'down') + '">' + word + (diff > 0 ? 'more' : 'less') + '</span> than a usual day (' + say + ')';
}

function riyadhTime(ms){ return new Intl.DateTimeFormat('en-US', { timeZone:'Asia/Riyadh', hour:'numeric', minute:'2-digit' }).format(new Date(ms)); }
function gapsOf(day){
  var lo = Date.parse(day + 'T00:00:00+03:00'), hi = lo + 86400000;
  return DAYS.gaps.filter(function(g){ return Date.parse(g.from) < hi && Date.parse(g.to) > lo; });
}
/* The stretch of this day when nothing was recorded, and why. */
function gapNote(day){
  var lo = Date.parse(day + 'T00:00:00+03:00'), hi = lo + 86400000, html = '', list = gapsOf(day);
  for (var i = 0; i < list.length; i++){
    var a = Date.parse(list[i].from), b = Date.parse(list[i].to);
    html += '<div class="callout gap"><b>Nothing was recorded from ' + (a <= lo ? 'midnight' : esc(riyadhTime(a))) + ' to ' + (b >= hi ? 'midnight' : esc(riyadhTime(b))) + '.</b> '
      + esc(list[i].why || 'No request of any kind arrived, people or bots, so the site or its database was probably down.')
      + ' The figures of this day are lower than what really happened.</div>';
  }
  return html;
}

function lowNote(day){
  var r = DAYS.rows[day];
  if (!DAYS.tooLow || !r || !r.low || !r.low.length) return '';
  var names = r.low.map(function(k, i){ var l = (DAYS.by[k] || { label: k }).label; return i ? l.toLowerCase() : l; }).join(' and ');
  return '<div class="callout gap"><b>' + esc(names) + ' read too low on this day.</b> ' + esc(DAYS.tooLow.why) + '</div>';
}

/* ---- the calendar ---- */
function dayPick(day){
  if (DAYS.today && day > DAYS.today) day = DAYS.today;
  DAY.sel = day;
  DAY.month = day.slice(0, 7);
}
function monthAdd(ym, n){ var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n; return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); }
function monthName(ym){ return MONTHS[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4); }
function daysIn(ym){ var out = [], d = ym + '-01'; while (d.slice(0, 7) === ym){ out.push(d); d = dayAdd(d, 1); } return out; }

function calendarHtml(){
  var ym = DAY.month, key = DAY.metric, m = DAYS.by[key] || { label: key, unit: ['', ''] };
  var list = daysIn(ym), max = 0, total = 0, had = 0, best = '', i;
  for (i = 0; i < list.length; i++){
    var x = figure(list[i], key);
    if (x === null) continue;
    had++; total += x;
    if (x > max){ max = x; best = list[i]; }
  }
  var html = '<div class="calhead"><button type="button" data-month="-1" aria-label="The month before"' + (ym <= firstDay().slice(0, 7) ? ' disabled' : '') + '>&larr;</button><h2 aria-live="polite">' + esc(monthName(ym)) + '</h2>'
    + '<button type="button" data-month="1" aria-label="The month after"' + (ym >= DAYS.today.slice(0, 7) ? ' disabled' : '') + '>&rarr;</button></div>';
  html += '<label class="calpick">Show <select id="cal-metric">';
  for (var g = 0; g < GROUPS.length; g++){
    html += '<optgroup label="' + esc(GROUPS[g][1]) + '">';
    for (i = 0; i < DAYS.metrics.length; i++) if (DAYS.metrics[i].group === GROUPS[g][0]) html += '<option value="' + esc(DAYS.metrics[i].key) + '"' + (DAYS.metrics[i].key === key ? ' selected' : '') + '>' + esc(DAYS.metrics[i].label) + '</option>';
    html += '</optgroup>';
  }
  html += '</select></label><div class="calgrid">';
  var wd = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  for (i = 0; i < 7; i++) html += '<span class="wd" aria-hidden="true">' + wd[i] + '</span>';
  var lead = new Date(ym + '-01T00:00:00Z').getUTCDay();
  for (i = 0; i < lead; i++) html += '<span></span>';
  for (i = 0; i < list.length; i++){
    var d = list[i], n = Number(d.slice(8));
    if (d > DAYS.today){ html += '<span class="cd off"><span class="n">' + n + '</span></span>'; continue; }
    var v = figure(d, key), row = DAYS.rows[d], lvl = v === null ? 'nil' : 'l' + (v ? Math.max(1, Math.ceil(v / max * 5)) : 0);
    var say = longDay(d) + ': ' + sayOn(d, key) + (v === null ? '' : unitOf(key, v)) + (row && row.gap ? ', part of the day not recorded' : '') + (lowOn(d, key) ? ', read too low' : '') + (d === DAYS.today ? ', so far' : '');
    html += '<button type="button" class="cd ' + lvl + (d === DAYS.today ? ' today' : '') + '" data-day="' + d + '" aria-pressed="' + (d === DAY.sel) + '" aria-label="' + esc(say) + '" title="' + esc(say) + '">'
      + '<span class="n">' + n + '</span><span class="v">' + (v === null ? '' : esc(m.format === 'usd' ? (v ? (Math.round(v * 100) / 100) : 0) : short(v))) + '</span>' + (row && row.gap ? '<span class="g"></span>' : '') + '</button>';
  }
  html += '</div><div class="callegend"><span>0</span><i style="background:var(--bg);border:1px solid var(--line)"></i>';
  for (i = 1; i <= 5; i++) html += '<i style="background:var(--h' + i + ')"></i>';
  html += '<span>' + esc(max ? sayFigure(key, max) : 'most') + '</span><span class="sp"></span><i class="cd nil" style="min-height:0"></i><span>not recorded</span></div>';
  html += '<div class="callegend"><i style="width:7px;height:7px;border-radius:50%;background:var(--gold)"></i><span>part of the day was not recorded</span></div>';
  html += '<p class="calsum">' + (had
    ? '<b>' + esc(sayFigure(key, Math.round(total * 100) / 100)) + '</b>' + esc(unitOf(key, total)) + ' in ' + esc(monthName(ym)) + (ym === DAYS.today.slice(0, 7) ? ' so far' : '')
      + (max ? ', the most on ' + esc(niceDay(best)) : '') + '.' + (list.some(function(d){ return lowOn(d, key); }) ? ' The real number is higher: ' + (list.every(function(d){ return d > DAYS.today || figure(d, key) === null || lowOn(d, key); }) ? 'these days' : 'the days up to ' + esc(niceDay(dayAdd(riyadhDay(Date.parse(DAYS.tooLow.until)), -1)))) + ' read too low.' : '') + (m.utcDay ? ' Each person counts once a day, so the month adds up days, not people.' : '')
    : esc(m.label) + ' ' + (m.unit[1] ? 'were' : 'was') + ' not recorded in this month.') + '</p>';
  return html;
}

/* ---- one day ---- */
function dayName(day){
  if (day === DAYS.today) return 'Today, ' + longDay(day);
  if (day === dayAdd(DAYS.today, -1)) return 'Yesterday, ' + longDay(day);
  return longDay(day);
}
function sinceNote(day){
  var words = { traffic: 'Visitors, page views and bots', site: 'Accounts, designs and orders', editor: 'Editor sessions', ai: 'AI requests', security: 'Security counts', shares: 'Share presses' }, late = [], broken = [];
  var end = Date.parse(day + 'T00:00:00+03:00') + 86400000;
  for (var k in words){
    if (DAYS.unreadable.indexOf(k) >= 0) broken.push(words[k].toLowerCase());
    else if (DAYS.since[k] && Date.parse(DAYS.since[k]) >= end) late.push(words[k] + ' are kept from ' + niceDay(riyadhDay(Date.parse(DAYS.since[k]))) + ' ' + riyadhDay(Date.parse(DAYS.since[k])).slice(0, 4) + '.');
  }
  return (broken.length ? '<div class="callout bad"><b>Could not be read just now:</b> ' + esc(broken.join(', ')) + '. Press Refresh to try again.</div>' : '')
    + (late.length ? '<div class="callout"><b>Some of this day was not recorded.</b> ' + esc(late.join(' ')) + '</div>' : '');
}
function figRow(key, day){
  var m = DAYS.by[key], v = figure(day, key), u = usualOf(day, key);
  return '<div class="fig' + (v === 0 ? ' zero' : '') + '"><span class="fl">' + esc(m.label) + '</span><span class="fv' + (v === null ? ' none' : '') + '">' + esc(sayOn(day, key)) + '</span>'
    + (v !== null && u ? '<span class="fu">a usual day: ' + esc(sayUsual(key, u)) + '</span>' : '') + '</div>';
}
function dayPanel(){
  var day = DAY.sel, ans = DAY_CACHE[day], top = ['visitors', 'views', 'signups', 'bots'], i, k;
  var html = '<div class="dayhead" id="day-top"><div><h2>' + esc(dayName(day)) + '</h2><p>Midnight to midnight in Riyadh. Visitors and different bots are counted from 3 AM to 3 AM.</p></div>'
    + '<div class="daynav"><button type="button" data-step="-1" aria-label="The day before"' + (day <= firstDay() ? ' disabled' : '') + '>&larr;</button>'
    + '<input type="date" id="day-date" aria-label="Go to a day" min="' + esc(firstDay()) + '" max="' + esc(DAYS.today) + '" value="' + esc(day) + '">'
    + '<button type="button" data-step="1" aria-label="The day after"' + (day >= DAYS.today ? ' disabled' : '') + '>&rarr;</button>'
    + (day === DAYS.today ? '' : '<button type="button" data-day="' + esc(DAYS.today) + '">Today</button>') + '</div></div>';
  html += gapNote(day) + lowNote(day) + sinceNote(day);
  if (!DAYS.rows[day]) return html + '<p class="loading" role="status">' + (DAYS.error ? 'The figures of this day did not load.' : 'Loading\\u2026') + '</p>';
  html += '<div class="heroes four">';
  for (i = 0; i < top.length; i++) html += heroCard(top[i], day, {});
  html += '</div>';

  html += hoursChart(ans, day);

  html += '<div class="figs">';
  for (i = 0; i < GROUPS.length; i++){
    var rows = '', how = '';
    for (k = 0; k < DAYS.metrics.length; k++){
      var m = DAYS.metrics[k];
      if (m.group !== GROUPS[i][0]) continue;
      how += '<br><b>' + esc(m.label) + ':</b> ' + esc(m.how);
      if (top.indexOf(m.key) >= 0) continue;
      rows += figRow(m.key, day);
    }
    if (GROUPS[i][0] === 'people'){
      var v = figure(day, 'visitors'), p = figure(day, 'views'), b = figure(day, 'bots');
      if (v && p !== null && !lowOn(day, 'visitors')) rows += '<div class="fig"><span class="fl">Pages per visitor</span><span class="fv">' + fmt(Math.round(p / v * 10) / 10) + '</span></div>';
      if (p !== null && p + b) rows += '<div class="fig"><span class="fl">Share of requests from bots</span><span class="fv">' + pct(b, p + b) + '</span></div>';
    }
    if (rows) html += '<div class="card"><p class="lt">' + esc(GROUPS[i][1]) + '</p>' + rows + '<details class="k-how"><summary>How these are counted</summary>' + how.slice(4) + '</details></div>';
  }
  html += '</div>';
  if (!ans) return html + '<p class="loading" role="status">Loading the pages, sources and hours\\u2026</p>';
  if (ans.error) return html + '<div class="callout bad"><b>The details of this day did not load</b> (HTTP ' + esc(ans.error) + ').</div>';
  return html + dayDetails(ans);
}
function hoursChart(ans, day){
  if (!ans || ans.error || !ans.traffic || figure(day, 'views') === null) return '';
  var by = {}, cols = [], now = Date.now(), lo = Date.parse(day + 'T00:00:00+03:00'), i, list = gapsOf(day);
  for (i = 0; i < ans.traffic.hourly.length; i++) by[ans.traffic.hourly[i].hour] = ans.traffic.hourly[i];
  for (i = 0; i < 24; i++){
    var a = lo + i * 3600000, x = by[i], off = list.some(function(g){ return Date.parse(g.from) <= a && Date.parse(g.to) >= a + 3600000; });
    cols.push({ label: hourName(i), name: hourName(i) + ' to ' + hourName((i + 1) % 24), values: x ? [x.views, x.bots] : off || a > now ? null : [0, 0], why: a > now ? 'not yet' : 'not recorded' });
  }
  return '<div style="margin-top:12px">' + chart({ title: 'Hour by hour', note: 'pages opened by people, and by bots; Riyadh time', first: 'Hour', cols: cols, ticks: 7,
    series: [{ name: 'People', unit: function(){ return 'by people'; } }, { name: 'Bots', unit: function(){ return 'by bots'; } }] }) + '</div>';
}
function pairs(list, field){ return (list || []).map(function(x){ return { key: x.key, visits: x[field || 'count'] }; }); }
function dayDetails(a){
  var t = a.traffic, html = '', i;
  if (t && figure(a.day, 'views') !== null){
    html += '<h2 class="sec">Where they came from, and what they opened <span class="hint">page views, bots left out</span></h2><div class="grid two">';
    html += barList('Where page views came from', 'Internal is moving around the site', t.sources, SOURCE_LABEL);
    html += barList('Pages', '', t.pages);
    html += barList('Referrers', 'the site that sent them', t.referrers, null, 'Nobody arrived from another site that says so.');
    if (t.countries.length) html += barList('Countries', '', t.countries.map(function(x){ return { key: countryName(x.key), visits: x.visits }; }));
    html += barList('Devices', '', t.devices, DEVICE_LABEL);
    html += barList('Languages', 'the browser language', t.languages.map(function(x){ return { key: languageName(x.key), visits: x.visits }; }));
    html += barList('Browsers', '', t.browsers);
    html += barList('Which bots', 'requests by program', t.botNames.map(function(x){ return { key: x.key || 'Name not kept yet', visits: x.visits }; }), null, 'No bots.');
    if (t.campaigns.length) html += barList('Your tagged links', 'platform / name', t.campaigns);
    if (t.shared.length) html += barList('Opened from a share', 'links visitors passed on', t.shared, SHARE_PLATFORM_LABEL);
    html += '</div>';
  }
  var more = '';
  if (a.signupsByHour.length){
    var by = {}, cols = [];
    for (i = 0; i < a.signupsByHour.length; i++) by[a.signupsByHour[i].hour] = a.signupsByHour[i].count;
    for (i = 0; i < 24; i++) cols.push({ label: hourName(i), name: hourName(i) + ' to ' + hourName((i + 1) % 24), values: [by[i] || 0] });
    more += chart({ title: 'New accounts, hour by hour', note: 'Riyadh time', first: 'Hour', cols: cols, ticks: 7, series: [{ name: 'New accounts', unit: function(v){ return plural(v, 'account', 'accounts'); } }] });
  }
  if (a.steps && a.steps.length) more += barList('What they did', 'sessions that did each thing; only visitors who accepted analytics', a.steps.slice(0, 14).map(function(s){ return { key: (FUNNEL_STEP[s.name] || [labelize(s.name)])[0], visits: s.sessions }; }));
  if (a.sharedTo.length) more += barList('Where they shared to', 'share presses', pairs(a.sharedTo), PLATFORM_LABEL);
  if (a.plans.length) more += barList('What they bought', 'paid orders', a.plans.map(function(x){ return { key: x.key, visits: x.count, more: 'SAR ' + fmt(x.amount) }; }), DAY_PLAN);
  if (a.aiKinds.length) more += barList('AI requests by kind', '', pairs(a.aiKinds), MODE_LABEL);
  if (a.aiReasons.length) more += barList('Why AI requests failed', '', a.aiReasons.map(function(x){ return { key: reasonLabel(x.key), visits: x.count }; }));
  if (more) html += '<h2 class="sec">What they did</h2><div class="grid two">' + more + '</div>';
  if (a.designs.length){
    html += '<h2 class="sec">Designs from this day that are public <span class="hint">the most viewed first, up to 10</span></h2><div class="card"><table><thead><tr><th class="name">Design</th><th>By</th><th class="r">Views, all time</th></tr></thead><tbody>';
    for (i = 0; i < a.designs.length; i++) html += '<tr><td class="name"><a href="/d/' + encodeURIComponent(a.designs[i].id) + '" target="_blank" rel="noopener">' + esc(a.designs[i].title) + '</a></td><td>' + (a.designs[i].owner ? '@' + esc(a.designs[i].owner) : '') + '</td><td class="r">' + fmt(a.designs[i].views) + '</td></tr>';
    html += '</tbody></table></div>';
  }
  return html;
}
var DAY_PLAN = { monthly: '30 days of Pro', match: 'Match pass', year: 'A year of Pro' };
var DEVICE_LABEL = { mobile: 'Phone', desktop: 'Computer', tablet: 'Tablet' };
function languageName(code){ try { return /^[a-z]{2,3}$/.test(code) ? new Intl.DisplayNames(['en'], { type: 'language' }).of(code) : code; } catch(e){ return code; } }
function countryName(code){ try { return /^[A-Z]{2}$/.test(code) ? new Intl.DisplayNames(['en'], { type: 'region' }).of(code) : code; } catch(e){ return code; } }

/* ---- the month as a table, and everything as a file ---- */
function monthTable(){
  var keys = ['visitors', 'views', 'signups', 'designs', 'orders', 'income', 'aiDesigns', 'bots', 'serverErrors'], list = daysIn(DAY.month).filter(function(d){ return d <= DAYS.today; }).reverse(), i, k;
  var html = '<h2 class="sec">Every day of ' + esc(monthName(DAY.month)) + ' <button type="button" id="days-csv">Download all days as CSV</button></h2><div class="card scroll"><table class="daytable"><thead><tr><th>Day</th>';
  for (k = 0; k < keys.length; k++) html += '<th>' + esc((DAYS.by[keys[k]] || {}).label || keys[k]) + '</th>';
  html += '</tr></thead><tbody>';
  for (i = 0; i < list.length; i++){
    html += '<tr' + (list[i] === DAY.sel ? ' aria-current="true"' : '') + '><td><button type="button" data-day="' + list[i] + '">' + esc(new Intl.DateTimeFormat('en-GB', { timeZone:'UTC', weekday:'short' }).format(new Date(list[i] + 'T00:00:00Z')) + ' ' + niceDay(list[i])) + '</button></td>';
    for (k = 0; k < keys.length; k++){ var v = figure(list[i], keys[k]); html += '<td' + (v ? '' : ' class="dim"') + '>' + (v === null ? 'not recorded' : esc(sayOn(list[i], keys[k]))) + '</td>'; }
    html += '</tr>';
  }
  return html + '</tbody></table></div>';
}
/* Every day that is loaded and every figure. An empty cell is not recorded. */
function daysCsv(){
  var days = Object.keys(DAYS.rows).sort(), lines = [['day', 'whole_day', 'gap', 'reads_too_low'].concat(DAYS.metrics.map(function(m){ return m.key; })).join(',')];
  for (var i = 0; i < days.length; i++){
    var r = DAYS.rows[days[i]];
    if (days[i] < firstDay()) continue;
    lines.push([days[i], r.partial ? 'no' : 'yes', r.gap ? 'yes' : 'no', (r.low || []).join(' ')].concat(DAYS.metrics.map(function(m){ var v = r.figures[m.key]; return v === null || v === undefined ? '' : v; })).join(','));
  }
  return lines.join('\\n') + '\\n';
}

function daysTab(){
  if (DAYS.error && !DAYS.metrics.length) return '<div class="callout bad"><b>The daily figures did not load</b> (HTTP ' + esc(DAYS.error) + '). Press Refresh to try again.</div>';
  if (!DAY.sel) dayPick(dayAdd(DAYS.today, -1));
  return '<div class="daywrap"><div class="cal" id="cal">' + calendarHtml() + '</div><div id="day-panel">' + dayPanel() + '</div></div><div id="day-month">' + monthTable() + '</div>';
}
/* Months before what was loaded are read when they are opened. */
async function needMonth(ym){
  var from = ym + '-01', to = dayAdd(monthAdd(ym, 1) + '-01', -1);
  if (to > DAYS.today) to = DAYS.today;
  if (DAYS.rows[from] && DAYS.rows[to]) return false;
  /* A week before it too, for "a usual day". */
  daysTake(await api('/api/admin/days?from=' + dayAdd(from, -7) + '&to=' + to));
  return true;
}
async function showDay(day, focus){
  dayPick(day);
  if (currentTab === 'days' && location.hash !== addressOf('days')) history.replaceState(null, '', addressOf('days'));
  paintDays(focus);
  if (!DAY_CACHE[day] || DAY_CACHE[day].error){
    var got = await Promise.all([api('/api/admin/day?day=' + day), needMonth(day.slice(0, 7))]);
    DAY_CACHE[day] = got[0].ok && got[0].data ? got[0].data : { error: got[0].status || 'no answer' };
    if (currentTab === 'days' && DAY.sel === day) paintDays(focus);
  }
}
/* From a chart or a figure on another screen: Back returns to that screen. */
function openDay(day){
  if (currentTab !== 'days'){
    dayPick(day);
    history.pushState(null, '', addressOf('days'));
    selectTab('days');
    return;
  }
  void showDay(day);
  var top = el('day-top');
  if (top && top.getBoundingClientRect().top < 0 || window.innerWidth <= 1100) if (top) top.scrollIntoView();
}
function paintDays(focus){
  if (currentTab !== 'days') return;
  /* What had the focus is drawn again, so it is given back. */
  el('dash-body').innerHTML = daysTab();
  hookDays();
  if (focus){ var n = el('dash-body').querySelector(focus); if (n && !n.disabled) n.focus({ preventScroll: true }); }
}
function wireDays(){ hookDays(); void showDay(DAY.sel); }
function hookDays(){
  var body = el('dash-body'), i, list = body.querySelectorAll('[data-month]');
  for (i = 0; i < list.length; i++) list[i].addEventListener('click', async function(e){
    var by = e.currentTarget.getAttribute('data-month'), at = '[data-month="' + by + '"]';
    DAY.month = monthAdd(DAY.month, Number(by));
    var ym = DAY.month;
    paintDays(at);
    if (await needMonth(ym) && DAY.month === ym) paintDays(at);
  });
  list = body.querySelectorAll('[data-step]');
  for (i = 0; i < list.length; i++) list[i].addEventListener('click', function(e){
    var by = e.currentTarget.getAttribute('data-step');
    void showDay(dayAdd(DAY.sel, Number(by)), '[data-step="' + by + '"]');
  });
  var pick = el('cal-metric'), date = el('day-date'), csv = el('days-csv'), cal = el('cal');
  if (pick) pick.addEventListener('change', function(){ DAY.metric = pick.value; paintDays('#cal-metric'); });
  if (date) date.addEventListener('change', function(){ if (date.value && date.value >= date.min && date.value <= DAYS.today) void showDay(date.value, '#day-date'); });
  if (csv) csv.addEventListener('click', function(){
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([daysCsv()], { type: 'text/csv' }));
    a.download = 'tifomaker-days-' + DAYS.today + '.csv';
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  });
  /* The arrow keys walk the calendar: a day across, a week down. */
  if (cal) cal.addEventListener('keydown', function(e){
    var by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], on = e.target.closest('.cd[data-day]');
    if (!by || !on) return;
    e.preventDefault();
    var to = cal.querySelector('.cd[data-day="' + dayAdd(on.getAttribute('data-day'), by) + '"]');
    if (to) to.focus();
  });
}
`;
