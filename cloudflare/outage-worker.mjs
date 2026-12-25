/**
 * The outside check, and the page for when nothing else can answer
 * (docs/outages.md). It runs at Cloudflare, in front of the site, so it is
 * there when the server is not.
 *
 *  - Every minute it asks the site whether it is there. Two minutes without an
 *    answer is a push to the owner's phone, again every half hour, and once
 *    when it is back. A server that is up tells the owner about its own
 *    database itself (server/src/outage.ts); this speaks up for it only when
 *    it says nobody has been told.
 *  - A page asked for while the server is gone gets a page that says so, and
 *    that asks again every 30 seconds. Every other request, and every answer
 *    the server does give, goes through untouched. If this script itself
 *    fails, or runs out of its free daily requests, the site is served as if
 *    it were not here.
 *
 * Bindings: STATE (a KV namespace: written only when something changes) and
 * PUSH_URL (secret: the same ntfy topic address as OUTAGE_PUSH_URL).
 */
const SITE = 'https://tifomaker.org';
const MIN = 60_000;
const TELL_AFTER = 2 * MIN;
/** The server tells the owner itself after two minutes; it gets three more to do it. */
const TELL_FOR_SERVER_AFTER = 5 * MIN;
const REMIND = 30 * MIN;
const PAGE_WAIT_MS = 20_000;

/** What Cloudflare or Railway answers in place of a server that is not there. */
const isGone = (res) =>
  res.status === 502 || res.status === 504 || (res.status >= 520 && res.status <= 530) || res.headers.get('x-railway-fallback') === 'true';

export const howLong = (ms) => {
  const min = Math.max(1, Math.round(ms / MIN));
  const h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;
};

const COPY = {
  en: {
    title: 'Tifo Maker is down right now.',
    body: "We've been alerted. This page checks again every 30 seconds and opens the site when it's back. If a tifo is open in another tab, keep that tab open.",
  },
  ar: {
    title: 'تيفو ميكر متوقف الحين.',
    body: 'وصلنا تنبيه بالعطل. هذي الصفحة تجرّب كل 30 ثانية وتفتح الموقع أول ما يرجع. إذا عندك تيفو مفتوح في صفحة ثانية، لا تسكّرها.',
  },
};

export function downPage(request) {
  const url = new URL(request.url);
  const ar = /^\/ar(\/|$)/.test(url.pathname) || /^ar\b/i.test(request.headers.get('accept-language') ?? '');
  const part = (lang, tag) => `<section lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><${tag}>${COPY[lang].title}</${tag}><p>${COPY[lang].body}</p></section>`;
  const html = `<!doctype html>
<html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30">
<meta name="robots" content="noindex">
<title>${COPY[ar ? 'ar' : 'en'].title}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-content: center; gap: 28px; padding: 32px 20px; box-sizing: border-box;
    background: #0B1020; color: #F1F4FB; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; }
  .mark { font-weight: 800; font-size: 20px; letter-spacing: .02em; }
  .mark b { color: #3B86EE; }
  section { max-width: 34rem; }
  h1, h2 { margin: 0 0 8px; line-height: 1.3; text-wrap: balance; }
  h1 { font-size: 28px; } h2 { font-size: 20px; }
  p { margin: 0; color: #B9C2D6; text-wrap: pretty; }
  section + section { border-top: 1px solid #26304A; padding-top: 24px; }
</style>
</head>
<body>
<div class="mark" dir="ltr">TIFO<b>MAKER</b></div>
${part(ar ? 'ar' : 'en', 'h1')}
${part(ar ? 'en' : 'ar', 'h2')}
</body>
</html>`;
  return new Response(request.method === 'HEAD' ? null : html, {
    // 503, so a search engine comes back later instead of keeping this as the page.
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': '30',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff',
    },
  });
}

async function push(env, title, message, priority) {
  const u = new URL(env.PUSH_URL);
  const res = await fetch(`${u.origin}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: u.pathname.slice(1), title, message, priority, tags: [priority > 3 ? 'rotating_light' : 'white_check_mark'], click: SITE }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`push refused: ${res.status}`);
}

/** Null when all is well, or what is wrong and how long to wait before saying so. */
async function look(now) {
  const get = (path) => fetch(`${SITE}${path}`, { headers: { 'user-agent': 'tifo-outage-check' }, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  let up = false;
  try {
    const res = await get('/health');
    up = res.status === 200 && (await res.json()).ok === true;
  } catch { /* no answer */ }
  if (!up) return { what: 'site', after: TELL_AFTER, title: 'Tifo Maker is down', message: 'The whole site is not answering. Open Railway and check the Tifo-Maker service.' };
  try {
    const s = await (await get('/api/status')).json();
    if (s.ok === false && s.alerted === false && now - Date.parse(s.since) >= TELL_FOR_SERVER_AFTER) {
      return { what: 'server', after: 0, title: `Tifo Maker: ${s.down.join(' and ')} not working`, message: 'The server found this but could not send its own alert. Open Railway and check.' };
    }
  } catch { /* an older server without it */ }
  return null;
}

export async function check(env, now = Date.now()) {
  const was = await env.STATE.get('down', 'json');
  const bad = await look(now);
  if (!bad) {
    if (!was) return;
    if (was.told) await push(env, 'Tifo Maker is back', `It was down for about ${howLong(now - was.since)}.`, 3);
    await env.STATE.delete('down');
    return;
  }
  const state = was?.what === bad.what ? was : { what: bad.what, since: was?.since ?? now, told: was?.told ?? null };
  const due = now - state.since >= bad.after && (!state.told || now - state.told >= REMIND);
  if (due) {
    await push(env, state.told ? `Still down after ${howLong(now - state.since)}` : bad.title, bad.message, state.told ? 4 : 5);
    state.told = now;
  }
  if (due || state !== was) await env.STATE.put('down', JSON.stringify(state));
}

export default {
  async fetch(request, _env, ctx) {
    ctx.passThroughOnException();
    const page = (request.method === 'GET' || request.method === 'HEAD') && /text\/html/.test(request.headers.get('accept') ?? '');
    if (!page) return fetch(request);
    let timer;
    try {
      const res = await Promise.race([fetch(request), new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer')), PAGE_WAIT_MS); })]);
      return isGone(res) ? downPage(request) : res;
    } catch {
      return downPage(request);
    } finally {
      clearTimeout(timer);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(check(env, event.scheduledTime));
  },
};
