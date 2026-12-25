/**
 * The pieces every screen is built from: figures, cards, lists, tables and the
 * one chart. A new panel should need nothing that is not here.
 *
 *   stat()      a number with its unit, its name, a line under it, and how it is counted
 *   chart()     bars over days or hours, with a tooltip, a legend and a table behind it
 *   barList()   a ranked list ("Pages viewed")
 *   tableCard() a table in a card
 *
 * Every value that came from outside goes through esc().
 */
export const UI = `
function niceDay(iso){
  var p = String(iso).split('-');
  if (p.length !== 3) return iso;
  var m = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(p[1])-1] || p[1];
  return Number(p[2]) + ' ' + m;
}
/* "Thursday 24 December 2026" */
function longDay(iso){
  return new Intl.DateTimeFormat('en-GB', { timeZone:'UTC', weekday:'long', day:'numeric', month:'long', year:'numeric' }).format(new Date(iso + 'T00:00:00Z')).replace(',', '');
}
function dayAdd(iso, n){ return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
/* The Riyadh date of a moment, as YYYY-MM-DD: what "today" is on every screen. */
function riyadhDay(ms){ return new Date(ms + 3 * 3600000).toISOString().slice(0, 10); }
/* 1 PM, 12 AM: the hours of a chart. */
function hourName(h){ return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); }
function plural(n, one, many){ return Number(n) === 1 ? one : many; }
/* 1,284 as 1.3k, for a calendar square. */
function short(n){
  n = Number(n) || 0;
  if (n < 1000) return String(Math.round(n * 10) / 10);
  if (n < 10000) return (Math.round(n / 100) / 10) + 'k';
  if (n < 1000000) return Math.round(n / 1000) + 'k';
  return (Math.round(n / 100000) / 10) + 'M';
}

/* A small number on its own card. */
function kpi(label, value, sub){
  return '<div class="card"><div class="k-val">' + (typeof value === 'string' ? esc(value) : fmt(value)) + '</div>'
    + '<div class="k-lab">' + esc(label) + '</div>'
    + (sub ? '<div class="k-sub n">' + esc(sub) + '</div>' : '') + '</div>';
}
/* A figure that says what it is: the number, its unit, a name, the period or
   split under it, and (folded) how it is counted. */
function stat(value, unit, label, sub, how){
  return '<div class="card"><div class="k-val">' + (typeof value === 'string' ? esc(value) : fmt(value))
    + (unit ? '<span class="k-unit">' + esc(unit) + '</span>' : '') + '</div>'
    + '<div class="k-lab">' + esc(label) + '</div>'
    + (sub ? '<div class="k-sub n">' + esc(sub) + '</div>' : '')
    + (how ? '<details class="k-how"><summary>How this is counted</summary>' + esc(how) + '</details>' : '') + '</div>';
}

/* One step of a path, as a share of the first. "unknown" draws a hatched bar
   and says so, for a step nobody recorded: a guess would look like a number. */
function stepRow(label, n, top, sub, unknown){
  var w = unknown ? 100 : (top ? Math.max(1.5, Math.min(100, n / top * 100)) : 0);
  return '<div class="step"><span>' + esc(label) + (sub ? '<br><span class="dim" style="font-size:12px">' + esc(sub) + '</span>' : '') + '</span>'
    + '<span class="sbar"><i' + (unknown ? ' class="unk"' : '') + ' style="width:' + w.toFixed(1) + '%"></i></span>'
    + '<span class="sn">' + (unknown ? '<span>not recorded</span>' : fmt(n) + (top && n !== top ? '<span>' + pct(n, top) + '</span>' : '')) + '</span></div>';
}

/* A ranked list. items: [{key, visits}]. One colour for every bar: the length
   is the message, and the names say which is which. */
function barList(title, caption, items, mapLabel, empty){
  var html = '<div class="card"><p class="lt">' + esc(title) + '</p>' + (caption ? '<p class="lc">' + esc(caption) + '</p>' : '');
  if (!items || !items.length) return html + '<p class="empty">' + esc(empty || 'Nothing recorded yet.') + '</p></div>';
  var max = 1, i;
  for (i = 0; i < items.length; i++) max = Math.max(max, Number(items[i].visits) || 0);
  for (i = 0; i < items.length; i++){
    var it = items[i], name = mapLabel ? (mapLabel[it.key] || labelize(it.key)) : it.key;
    html += '<div class="row"><div class="bg" style="width:' + Math.max(1, (Number(it.visits) || 0) / max * 100).toFixed(1) + '%"></div>'
      + '<div class="nm" title="' + esc(name) + '">' + esc(name) + '</div>'
      + '<div class="vv"><b>' + fmt(it.visits) + '</b>' + (it.more ? ' ' + esc(it.more) : '') + '</div></div>';
  }
  return html + '</div>';
}

function tableCard(head, rows, cols){
  if (!rows || !rows.length) return '<div class="card"><p class="lt">' + esc(head[0]) + '</p><p class="empty">Nothing yet.</p></div>';
  var th = '', body = '', i, c;
  for (i = 0; i < head.length; i++) th += '<th' + (i === 0 ? ' class="name"' : '') + '>' + esc(head[i]) + '</th>';
  for (i = 0; i < rows.length; i++){
    var td = '';
    for (c = 0; c < cols.length; c++){
      var v = cols[c](rows[i]);
      /* Numbers are written with their commas; a date or a label is printed as it is. */
      var isNum = (typeof v === 'number') || (typeof v === 'string' && v !== '' && !isNaN(Number(v)));
      td += '<td' + (c === 0 ? ' class="name" title="' + esc(String(v)) + '"' : '') + '>' + ((c === 0 || !isNum) ? esc(String(v)) : fmt(v)) + '</td>';
    }
    body += '<tr>' + td + '</tr>';
  }
  return '<div class="card"><table><thead><tr>' + th + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

/* ---- the chart ----
   Bars side by side, one column per day or hour. Made of boxes and words
   rather than one stretched picture, so it reads the same on a phone.
     title, note   what it shows, and anything needed to read it
     cols          [{ label, name, day, values:[..] }]; values null: not recorded
                   (label goes under the axis, name in the tooltip; day opens that day)
     series        [{ name, color }], stacked in this order; one series needs no legend
     say           how a value is written (default: a plain number)
   The same numbers are always in the table under it. */
var CHART_COLOR = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)'];
function niceMax(n){
  if (n <= 4) return n <= 1 ? 1 : (n <= 2 ? 2 : 4);
  var p = Math.pow(10, Math.floor(Math.log10(n))), m = n / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 4 ? 4 : m <= 6 ? 6 : m <= 8 ? 8 : 10) * p;
}
function chart(o){
  var cols = o.cols || [], S = o.series, say = o.say || fmt, i, k, top = 0, any = false, sum = 0;
  for (i = 0; i < cols.length; i++){
    var t = 0;
    if (!cols[i].values) continue;
    for (k = 0; k < S.length; k++) t += Number(cols[i].values[k]) || 0;
    if (t) any = true;
    sum += t;
    top = Math.max(top, t);
  }
  var html = '<div class="card chart"><p class="lt">' + esc(o.title) + '</p><p class="lc">' + esc(o.note || '') + '</p>';
  if (!any) return html + '<p class="empty">' + esc(o.empty || 'Nothing in this time.') + '</p></div>';
  var max = o.fraction ? top : niceMax(top);
  if (S.length > 1){
    html += '<div class="keys">';
    for (k = 0; k < S.length; k++) html += '<span><i style="background:' + (S[k].color || CHART_COLOR[k]) + '"></i>' + esc(S[k].name) + '</span>';
    html += '</div>';
  }
  html += '<div class="plot">';
  var marks = max >= 2 || o.fraction ? [0, 0.5, 1] : [0, 1];
  for (i = 0; i < marks.length; i++) html += '<div class="gl" style="bottom:' + marks[i] * 100 + '%"><span>' + esc(o.axis ? o.axis(max * marks[i]) : short(max * marks[i])) + '</span></div>';
  html += '<div class="cols">';
  for (i = 0; i < cols.length; i++){
    var c = cols[i], bars = '', tip = [c.name || c.label];
    if (!c.values) tip.push(['', c.why || 'not recorded']);
    else for (k = 0; k < S.length; k++){
      var v = Number(c.values[k]) || 0;
      tip.push([S.length > 1 ? (S[k].color || CHART_COLOR[k]) : '', say(v) + ' ' + (S[k].unit ? S[k].unit(v) : S[k].name.toLowerCase())]);
      if (v) bars += '<i style="height:' + Math.max(0.8, v / max * 100).toFixed(2) + '%;background:' + (S[k].color || CHART_COLOR[k]) + '"></i>';
    }
    if (c.extra) tip.push(['', c.extra]);
    var words = tip[0] + ': ' + tip.slice(1).map(function(x){ return x[1]; }).join(', ');
    html += (c.day ? '<button type="button" data-day="' + esc(c.day) + '"' : '<span') + ' class="col' + (c.values ? '' : ' nil') + '" aria-label="' + esc(words) + '" data-tip="' + esc(JSON.stringify(tip)) + '">' + bars + (c.day ? '</button>' : '</span>');
  }
  html += '</div></div><div class="xs" aria-hidden="true">';
  var n = cols.length, want = Math.min(n, o.ticks || 5);
  for (i = 0; i < want; i++){
    var at = want === 1 ? 0 : Math.round(i * (n - 1) / (want - 1));
    html += '<span class="' + (i === 0 ? 'a' : i === want - 1 ? 'z' : '') + '" style="left:' + (i === 0 ? 0 : i === want - 1 ? 100 : (at + 0.5) / n * 100).toFixed(2) + '%">' + esc(cols[at].label) + '</span>';
  }
  html += '</div><details class="tv"><summary>Show as a table</summary><div class="scroll fit"><table><thead><tr><th>' + esc(o.first || 'Day') + '</th>';
  for (k = 0; k < S.length; k++) html += '<th class="r">' + esc(S[k].name) + '</th>';
  html += '</tr></thead><tbody>';
  for (i = cols.length - 1; i >= 0; i--){
    html += '<tr><td>' + esc(cols[i].name || cols[i].label) + '</td>';
    for (k = 0; k < S.length; k++) html += '<td class="r">' + (cols[i].values ? esc(say(Number(cols[i].values[k]) || 0)) : 'not recorded') + '</td>';
    html += '</tr>';
  }
  return html + '</tbody></table></div></details></div>';
}

/* The tooltip: one for the page, filled as text, never as HTML. */
function wireTips(){
  var tip = el('tip'), on = null;
  function show(node){
    var rows;
    on = node;
    try { rows = JSON.parse(node.getAttribute('data-tip')); } catch(e){ return; }
    tip.textContent = '';
    var head = document.createElement('div');
    head.className = 'tt';
    head.textContent = rows[0];
    tip.appendChild(head);
    for (var i = 1; i < rows.length; i++){
      var line = document.createElement('div'), val = document.createElement('b');
      line.className = 'tr';
      if (rows[i][0]){ var key = document.createElement('i'); key.style.background = rows[i][0]; line.appendChild(key); }
      val.textContent = rows[i][1];
      line.appendChild(val);
      tip.appendChild(line);
    }
    tip.hidden = false;
    var b = node.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, b.left + b.width / 2 - w / 2)) + 'px';
    tip.style.top = Math.max(8, b.top - h - 8) + 'px';
  }
  function hide(){ on = null; tip.hidden = true; }
  function find(e){ return e.target && e.target.closest ? e.target.closest('[data-tip]') : null; }
  document.addEventListener('pointerover', function(e){ var n = find(e); if (n && n !== on) show(n); else if (!n && on) hide(); });
  document.addEventListener('focusin', function(e){ var n = find(e); if (n) show(n); });
  document.addEventListener('focusout', hide);
  window.addEventListener('scroll', hide, { passive: true });
  window.addEventListener('hashchange', hide);
}

/* One line icons, 24 by 24, for the menu and the bar. */
var ICON = {
  board:'M4 11.5 12 4l8 7.5M6 10v9h12v-9M10 19v-5h4v5', days:'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4',
  review:'M9 5h10M9 12h10M9 19h10M4 5l1 1 2-2M4 12l1 1 2-2M4 19l1 1 2-2', feedback:'M4 5h16v11H10l-4 4v-4H4z',
  traffic:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.6 2.7-6 6-6s6 2.4 6 6M16 4.5a3.5 3.5 0 0 1 0 6.200M18 14.500c1.900.9 3 2.900 3 5.500', funnel:'M4 5h16l-6 8v6l-4-2v-4z',
  pro:'M4 8l4.500 4L12 6l3.500 6L20 8l-1.500 10h-13z', orders:'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', members:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.500-7 8-7s8 3 8 7', prices:'M4 4h8l8 8-8 8-8-8zM8.500 8.500h.01',
  ai:'M12 4l1.800 5.200L19 11l-5.200 1.800L12 18l-1.800-5.200L5 11l5.200-1.800zM19 16v4M17 18h4', events:'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.500 5 4 5M16 6h4c0 3-1.500 5-4 5M12 14v4M8 20h8', library:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  email:'M4 6h16v12H4zM4 7l8 6 8-6', security:'M12 3l8 3v6c0 4.500-3.300 7.700-8 9-4.700-1.300-8-4.500-8-9V6z', menu:'M4 7h16M4 12h16M4 17h16'
};
function icon(id){ return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (ICON[id] || '') + '"/></svg>'; }
`;
