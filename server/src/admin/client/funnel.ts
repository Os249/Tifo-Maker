/** What they do: steps in the editor, shares, and all-time engagement. */
export const FUNNEL = `
/* The rows used to print the raw event name: "Paint First", "View 3d",
   "Account Prompt". Those are the names the code uses, not what happened to a
   person, and you had to remember which was which. */
var FUNNEL_STEP = {
  landed:         ['Opened the editor',      'arrived on /app'],
  project_created:['Created a project',      'named it and picked a stadium'],
  paint_first:    ['Painted something',      'first brush stroke'],
  view_3d:        ['Looked at it in 3D',     'opened the stadium or split view'],
  draft_restored: ['Came back to their work','their draft was still here on a later visit'],
  save_clicked:   ['Pressed Save',           ''],
  save_local:     ['Kept it in the browser', 'saved without an account'],
  account_prompt: ['Saw the account offer',  'shown only after a save worked'],
  auth_opened:    ['Opened the sign-up form',''],
  signed_up:      ['Created an account',     ''],
  draft_claimed:  ['Moved it to the account','the work survived the sign-up'],
  published:      ['Published it',           'visible in the community'],
  exported:       ['Exported a PDF or CSV',  'the production files'],
  view_banner:    ['Opened the Banner view', ''],
  post_opened:    ['Opened Post it',         'the picture of their tifo, ready to post'],
  shared:         ['Shared it',              'a share button, the phone share sheet or copy link'],
  guide_started:  ['Started the guide',      'the guided first tifo, on a first project'],
  guide_done:     ['Followed it to Post it', 'all four steps'],
  guide_free:     ['Left it for Free mode',  'the whole editor, part way through'],
  ai_cta:         ['Pressed Generate with AI','on the Projects page'],
  ai_bar:         ['Asked the AI from the canvas bar','in the editor'],
  template_cta:   ['Pressed Use as template','on the home page'],
  pro_viewed:     ['Opened the Pro page','/pro'],
  event_view:     ['Opened a tifo event','its page'],
  event_enter:    ['Entered a tifo event','one tifo per account'],
  event_vote:     ['Voted in a tifo event','for an entry'],
  pro_limit:      ['Met a Pro limit card','an allowance used up'],
  pro_notify:     ['Pressed Tell me when Pro opens','from before Pro was on sale'],
  pro_rated:      ['Rated Pro','once their Pro had ended'],
  pro_ask_seen:   ['Asked in the editor','the founding-fans card, once'],
  pro_price:      ['Answered the price question','on /pro or the card in the editor, before Pro was on sale'],
  pro_checkout:   ['Pressed Get Pro','sent to Moyasar to pay'],
  pro_paid:       ['Came back with Pro on','paid'],
  gift_accepted:  ['Accepted the 7-day gift','Pro for 7 days'],
  cutout_used:    ['Got a smart cut-out','a picture lifted out'],
  export_sheet:   ['Saw the export sheet','their tifo had Pro items'],
  export_free:    ['Exported without Pro items','the free version'],
  pro_offer_post:    ['Saw Pro on Post it','the Pro versions row'],
  pro_offer_share:   ['Saw Pro on the share dialog','the row to the Pro versions'],
  pro_offer_export:  ['Saw a Pro offer on the export sheet','their tifo had Pro items'],
  pro_offer_page:    ['Saw the Pro page on sale','with the price'],
  pro_offer_giftend: ['Saw the offer after the gift','the gift-end card'],
  pro_offer_limit:   ['Saw a Pro offer at a limit','what Pro adds'],
  pro_offer_account: ['Saw a Pro offer on the account page',''],
  pro_get_post:      ['Pressed Get Pro on Post it',''],
  pro_get_share:     ['Pressed Get Pro from the share dialog',''],
  pro_get_export:    ['Pressed Get Pro on the export sheet',''],
  pro_get_page:      ['Pressed Get Pro on the Pro page',''],
  pro_get_giftend:   ['Pressed Keep Pro after the gift',''],
  pro_get_limit:     ['Pressed Get Pro at a limit',''],
  pro_get_account:   ['Pressed Get Pro on the account page',''],
  pro_preview_post:  ['Previewed Pro on Post it','their own tifo as the vertical video'],
  monthly_bought:    ['Bought 30 days of Pro','came back from paying'],
  match_bought:      ['Bought a match pass','came back from paying'],
  year_bought:       ['Bought a year of Pro','came back from paying'],
  pro_plans_post: ['Saw the plan list on Post it',''],
  pro_plans_share: ['Saw the plan list on the share dialog',''],
  pro_plans_export: ['Saw the plan list on the export sheet',''],
  pro_plans_page: ['Saw the plan list on the Pro page',''],
  pro_plans_giftend: ['Saw the plan list after the gift',''],
  pro_plans_limit: ['Saw the plan list on a limit card',''],
  pro_plans_account: ['Saw the plan list on the account page',''],
  pro_pick_monthly_post: ['Chose the month on Post it',''],
  pro_pick_monthly_share: ['Chose the month on the share dialog',''],
  pro_pick_monthly_export: ['Chose the month on the export sheet',''],
  pro_pick_monthly_page: ['Chose the month on the Pro page',''],
  pro_pick_monthly_giftend: ['Chose the month after the gift',''],
  pro_pick_monthly_limit: ['Chose the month on a limit card',''],
  pro_pick_monthly_account: ['Chose the month on the account page',''],
  pro_pick_match_post: ['Chose the match pass on Post it',''],
  pro_pick_match_share: ['Chose the match pass on the share dialog',''],
  pro_pick_match_export: ['Chose the match pass on the export sheet',''],
  pro_pick_match_page: ['Chose the match pass on the Pro page',''],
  pro_pick_match_giftend: ['Chose the match pass after the gift',''],
  pro_pick_match_limit: ['Chose the match pass on a limit card',''],
  pro_pick_match_account: ['Chose the match pass on the account page',''],
  pro_pick_year_post: ['Chose the year on Post it',''],
  pro_pick_year_share: ['Chose the year on the share dialog',''],
  pro_pick_year_export: ['Chose the year on the export sheet',''],
  pro_pick_year_page: ['Chose the year on the Pro page',''],
  pro_pick_year_giftend: ['Chose the year after the gift',''],
  pro_pick_year_limit: ['Chose the year on a limit card',''],
  pro_pick_year_account: ['Chose the year on the account page',''],
  gift_auto:         ['The gift started by itself','7 days of Pro'],
  gift_welcome:      ['Saw the gift welcome','Pro is on for 7 days'],
  gift_end_seen:     ['Saw the gift-end card','what they made, and the price'],
  bought_after_gift: ['Paid after their gift',''],
  signup_offer_post: ['Offered an account on Post it','one line, Google or email'],
  signup_post:       ['Made an account from Post it',''],
};

/* Only these are a sequence everyone passes through in order, so only these get
   a drop-off figure. The rest are side signals - a draft being restored is not
   a stage between painting and saving, and printing "-3" beside it invented a
   loss that never happened. */
var MAIN_PATH = ['landed', 'paint_first', 'view_3d', 'save_clicked', 'signed_up', 'published'];

/* One step: how many sessions did it. On the main path the bar and the percent
   are that step against "Opened the editor". Off it there is no percent: those
   things can happen in a session that never opened the editor (the Pro page,
   an event page), so a share of editor sessions means nothing and could pass
   100%. The old "lost since the step above" figure is gone: each step is
   counted on its own, nobody is made to do them in this order, and a step
   could be larger than the one above it. */
function funnelRow(s, top){
  var n = Number(s.sessions)||0;
  var meta = FUNNEL_STEP[s.name] || [labelize(s.name), ''];
  var w = top && n ? Math.max(1.5, Math.min(100, n / top * 100)) : 0;
  return '<div class="frow"><div class="flab">' + esc(meta[0])
    + (meta[1] ? '<span class="fsub">' + esc(meta[1]) + '</span>' : '') + '</div>'
    + '<div class="fbar"><div class="ffill" style="width:' + w.toFixed(1) + '%"></div></div>'
    + '<div class="fnum">' + fmt(n) + (top ? ' <span class="dim">' + pct(n, top) + '</span>' : '')
    + '</div></div>';
}

function funnelHtml(funnel){
  var steps = (funnel && funnel.steps) || [];
  if (!steps.length) return '<div class="card"><p class="empty">No funnel data captured yet.</p></div>';
  var byName = {}, i;
  for (i=0;i<steps.length;i++) byName[steps[i].name] = steps[i];
  var top = byName.landed ? (Number(byName.landed.sessions)||0) : 0;

  var html = '<div class="card"><p class="lt">In the editor</p>'
    + '<p class="lc">sessions that did each thing, and that as a share of the sessions that opened the editor</p>';
  for (i=0;i<MAIN_PATH.length;i++){
    var s = byName[MAIN_PATH[i]];
    if (!s) continue;
    html += funnelRow(s, top);
  }
  html += '</div>';

  var side = steps.filter(function(x){ return MAIN_PATH.indexOf(x.name) === -1; });
  var max = 0;
  for (i=0;i<side.length;i++) if ((Number(side[i].sessions)||0) > max) max = Number(side[i].sessions)||0;
  if (side.length){
    html += '<div class="card">'
      + '<p class="lt">Everything else that is counted</p>'
      + '<p class="lc">sessions that did each thing; bars compare them with each other, not with the editor</p>';
    for (i=0;i<side.length;i++){
      var x = side[i], n = Number(x.sessions)||0, meta = FUNNEL_STEP[x.name] || [labelize(x.name), ''];
      html += '<div class="frow"><div class="flab">' + esc(meta[0]) + (meta[1] ? '<span class="fsub">' + esc(meta[1]) + '</span>' : '') + '</div>'
        + '<div class="fbar"><div class="ffill" style="width:' + (max ? Math.max(n ? 1.5 : 0, n / max * 100) : 0).toFixed(1) + '%"></div></div>'
        + '<div class="fnum">' + fmt(n) + '</div></div>';
    }
    html += '</div>';
  }
  return html;
}

/* ---------- sharing ---------- */

var PLATFORM_LABEL = {
  whatsapp:'WhatsApp', x:'X', twitter:'X / Twitter', telegram:'Telegram', facebook:'Facebook',
  reddit:'Reddit', email:'Email', instagram:'Instagram', tiktok:'TikTok', discord:'Discord', snapchat:'Snapchat',
  copy:'Copy link', webshare:'Device share sheet', qr:'QR code', link:'Direct link'
};
/* Bars for share destinations. Presses and opens are separate numbers on
   purpose: one is intent, the other is arrival, and summing them means nothing. */
function shareBars(title, caption, items){
  var html = '<div class="card"><p class="lt">' + esc(title) + '</p><p class="lc">' + esc(caption) + '</p>';
  if (!items || !items.length){ return html + '<p class="empty">Nothing recorded yet.</p></div>'; }
  var max = 0, i;
  for (i=0;i<items.length;i++){ if ((Number(items[i].shares)||0) > max) max = Number(items[i].shares)||0; }
  if (!max) max = 1;
  for (i=0;i<items.length;i++){
    var it = items[i];
    var name = PLATFORM_LABEL[it.key] || labelize(it.key);
    var w = Math.max(1.5, (Number(it.shares)||0) / max * 100);
    html += '<div class="row">'
      + '<div class="bg" style="width:' + w.toFixed(1) + '%"></div>'
      + '<div class="nm" title="' + esc(name) + '">' + esc(name) + '</div>'
      + '<div class="vv"><b>' + fmt(it.shares) + '</b> <span class="dim">/ ' + fmt(it.opens) + '</span></div>'
      + '</div>';
  }
  return html + '</div>';
}

/* Presses beside opens, day by day. They are two different things (a wish and
   an arrival), so they are two charts and are never added together. */
function shareChart(daily){
  if (!daily || daily.length < 2) return '<div class="card"><p class="lt">Day by day</p><p class="empty">Not enough days yet.</p></div>';
  function one(title, key, unit){
    return chart({ title: title, note: niceDay(daily[0].day) + ' to ' + niceDay(daily[daily.length - 1].day), series: [{ name: title, unit: function(){ return unit; } }],
      cols: daily.map(function(d){ return { label: niceDay(d.day), name: longDay(d.day), day: d.day, values: [Number(d[key]) || 0] }; }) });
  }
  return one('Share presses per day', 'shares', 'pressed') + one('Shared links opened per day', 'opens', 'opened');
}

function sharesSection(sh, days){
  if (!sh) return '<div class="card"><p class="empty">Share data unavailable.</p></div>';
  var shares = Number(sh.shares)||0, opens = Number(sh.opens)||0;
  var inb = sh.inbound || null;

  var html = '<div class="grid">';
  html += stat(shares, plural(shares, 'press', 'presses'), 'Share buttons pressed', 'on published tifos',
    'A press on a share button, counted once a day for each person, tifo and platform. Presses on a private tifo are not recorded.');
  html += stat(opens, plural(opens, 'page view', 'page views'), 'Opened from a shared link', 'reloads and repeat opens count again',
    'Page views that arrived on a link made by the share buttons (the link carries a tag). It counts views, not people.');
  html += stat(sh.designsShared, plural(sh.designsShared, 'tifo', 'tifos'), 'Tifos shared', 'different tifos with a press', '');
  html += stat(shares ? (Math.round((opens/shares)*100)/100) : 0, '', 'Page views per press', 'opens divided by presses', 'A rough ratio: presses are counted once a day per person, opens every time.');
  html += '</div>';

  html += '<div class="grid two">';
  html += shareBars('Where they shared to', 'shared / opened · last ' + days + ' days', sh.platforms);
  html += shareChart(sh.daily);
  html += '</div>';

  html += '<div class="grid two">';
  html += tableCard(['Most-shared tifos','Shares'], sh.topDesigns,
    [function(d){ return (d.title || 'Untitled') + (d.owner ? ' · @' + d.owner : ''); }, function(d){ return d.shares; }]);
  html += inb
    ? barList('Most-viewed tifo pages', 'page views, the top 10, however people got there', inb.pages)
    : '<div class="card"><p class="lt">Most-viewed tifo pages</p><p class="empty">Traffic measurement is off.</p></div>';
  html += '</div>';

  if (inb){
    html += '<div class="grid">';
    html += stat(inb.visits, plural(inb.visits, 'page view', 'page views'), 'Views of tifo pages', 'every tifo page, counts everyone',
      'Page views of any published tifo page (/t/ and /d/ links, English and Arabic), however the visitor got there: a shared link, the community, or the owner looking at their own.');
    html += stat(inb.tifosOpened, plural(inb.tifosOpened, 'tifo', 'tifos'), 'Different tifos viewed', 'with at least one page view', '');
    html += '</div>';
    if (inb.social && inb.social.length){
      html += barList('Page views sent by social and messaging sites', 'to any page of the site, among the 15 biggest referrers', inb.social);
    }
  }

  html += '<div class="callout"><b>A share is a button press, not a delivered message.</b> Once the platform takes over, nothing on this site can see whether it was sent, so treat <em>Shared</em> as intent and <em>Links opened</em> as the result. The two do not have to match, and opens can exceed shares when one link is passed on repeatedly.<br><br><b>Links opened is counted from the link itself.</b> Every share button tags its link with the platform (utm_medium=share), so an opened link is counted even from WhatsApp, Telegram and Discord, which send no referrer. Links shared before 30 Sep 2026 carried no tag and are not in it. The list of social and messaging sites above goes by the referrer instead, so it is a floor: most messaging apps send none.</div>';
  return html;
}


function funnelTab(){
  var t = (DATA.ov && DATA.ov.totals) || {};
  var html = '<h2 class="sec">In the editor <span class="hint">last ' + DATA.days + ' days &middot; sessions &middot; only visitors who accepted analytics</span></h2>';
  html += funnelHtml(DATA.funnel);
  html += '<p class="note">A session is one browser tab, so one person with two tabs is two sessions. These are only recorded for visitors who accept analytics, so they are lower than the visitor numbers and will never match them. Each row is counted by itself: it is not one group of people followed from step to step, so compare the sizes, and do not read a difference between two rows as people lost.</p>';
  html += '<h2 class="sec">Sharing <span class="hint">' + esc(spanLabel(DATA.sh && DATA.sh.daily, DATA.days)) + ' &middot; counts everyone</span></h2>';
  html += sharesSection(DATA.sh, DATA.days);
  html += '<h2 class="sec">Engagement <span class="hint">all time</span></h2><div class="grid">';
  html += stat(t.votes, plural(t.votes, 'like', 'likes'), 'Likes', fmt(t.dislikes) + plural(t.dislikes, ' dislike', ' dislikes') + ', counted apart', '');
  html += stat(t.comments, plural(t.comments, 'comment', 'comments'), 'Comments', '', '');
  html += stat(t.follows, plural(t.follows, 'follow', 'follows'), 'Follows', '', '');
  html += stat(t.photos, plural(t.photos, 'photo', 'photos'), 'Match photos', fmt(t.verifiedPhotos) + ' verified', '');
  html += '</div>';
  return html;
}
`;
