/**
 * 6 Dec 2026 in a real browser: Pro's row on Post it starts open
 * (PRO_POST_OPEN; src/ui/postPro.ts).
 *
 * 1 Dec 2026: in a week 23 sessions saw the closed row "Pro versions of this
 * tifo" on Post it and none opened it, so nobody saw their own tifo as the
 * vertical film.
 *
 *   switch on    for a fan without Pro the row is open when the sheet opens,
 *                and their own film plays by itself when they scroll to it,
 *                under the sheet's own buttons, which stay first; focus is
 *                not moved. Under reduced
 *                motion the row is open and the play button waits. A fan
 *                whose Pro is running gets the row closed, as before.
 *   switch off   the row is closed until it is pressed, as before.
 *
 * Against real servers on memory stores. No real key, card or email.
 * Self-contained: it boots its own servers (ports 8985 and 8986).
 * Needs a build:   npm run build && node e2e-post-open.mjs
 * OPEN_SHOTS=<folder> saves screenshots of the sheet.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const PORT = 8985;      // PRO_POST_OPEN on
const PORT_OFF = 8986;  // off (PRO_POST_OFFERS on)
const B = `http://127.0.0.1:${PORT}`;
const OFF = `http://127.0.0.1:${PORT_OFF}`;
const ADMIN_PW = 'e2e post open admin password';
const SHOTS = process.env.OPEN_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const out = { [B]: [], [OFF]: [] };

const boot = (port, base, env) => {
  const s = spawn(process.execPath, ['--import', 'tsx', 'server/src/server.ts'], {
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'development', DATABASE_URL: '', RESEND_API_KEY: '', GEMINI_API_KEY: '', AI_MODEL_PREMIUM: '',
      AI_CLOUDFLARE_ACCOUNT_ID: '', AI_CLOUDFLARE_API_TOKEN: '', AI_ADMIN_PASSWORD: ADMIN_PW, PUBLIC_URL: base,
      PRO_PREVIEW_USERS: '', MOYASAR_SECRET_KEY: '', PRO_PAYMENTS: '', PRO_AUTO_GIFT: '', PRO_GIFT_MAILS: '', PRO_GIFT_PAUSE: '',
      PRO_RATINGS: '', PRO_RATINGS_SHOW: '', PRO_THREE_PLANS: '', PRO_MATCH_PASS: '', PRO_YEAR: '', PRO_MONTHLY_PRICE: '', LAUNCH_JOB: 'off',
      PRO_MODE: 'on', PRO_USE_LOG: '', PRO_POST_OFFERS: 'on', PRO_POST_OPEN: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.stdout.on('data', (d) => out[base].push(String(d)));
  s.stderr.on('data', (d) => out[base].push(String(d)));
  return s;
};
const servers = [boot(PORT, B, { PRO_POST_OPEN: 'on' }), boot(PORT_OFF, OFF, {})];
const stop = () => { for (const s of servers) { try { s.kill(); } catch { /* gone */ } } };
process.on('exit', stop);
for (const base of [B, OFF]) {
  let up = false;
  for (let i = 0; i < 160 && !up; i++) {
    up = await fetch(`${base}/health`).then((r) => r.ok).catch(() => false);
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  if (!up) { console.error('server never came up\n' + out[base].join('').slice(-3000)); stop(); process.exit(1); }
}

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { (ok ? pass++ : fail++); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); };
const api = async (base, path, token, init = {}) => {
  const r = await fetch(base + path, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers || {}) } });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const codeFor = async (base, email) => {
  for (let i = 0; i < 40; i++) {
    const mails = out[base].join('').split('[email:dev] ').filter((m) => m.startsWith(`to=${email} `));
    const m = mails.map((x) => /Your TifoMaker code: (\d{6})/.exec(x)).filter(Boolean).pop();
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
};
const account = async (base, username) => {
  const [tpl] = (await api(base, '/api/templates')).json;
  const cells = new Uint8Array(tpl.seatCount);
  const from = Math.floor(tpl.seatCount * 0.08), to = Math.floor(tpl.seatCount * 0.2);
  for (let i = from; i < to; i++) cells[i] = 1 + (Math.floor(i / 97) % 3);
  const email = `${username}@tifomaker-e2e.org`;
  const r = await api(base, '/api/auth/register', null, { method: 'POST', body: JSON.stringify({ username, password: 'harbor-kite-moss-31', email, acceptedVersion: 'test' }) });
  const token = r.json?.token;
  await api(base, '/api/auth/verify/code', token, { method: 'POST', body: JSON.stringify({ code: await codeFor(base, email) }) });
  const d = await api(base, '/api/designs', token, { method: 'POST', body: JSON.stringify({ title: `${username} wall`, templateId: tpl.id, templateVersion: tpl.version, palette: ['#262a33', '#1c5fd9', '#f2f1ec', '#e8b73a'], cellsGzB64: gzipSync(cells).toString('base64') }) });
  return { token, design: d.json?.id };
};

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] }).catch(() => chromium.launch());
const errs = [];
const waitFor = (p, fn, arg = null, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false);
const LS = { tifo_consent_v1: 'essential', tifo_guide_v1: 'done', tifo_onboarded_v1: '1', tifo_news_banners_v1: '1', tifo_news_leagues_v2: '1', tifo_news_grounds_v1: '1', tifo_price_ask_v1: '{"n":2,"until":0}', tifo_banner_tour_v1: '1', tifo_post_nudge_v1: '1', tifo_view_v1: '2d' };

/** Open the editor on the fan's design and open Post it. Presses nothing on Pro's part. */
const sheet = async (base, who, { lang = 'en', w = 1440, h = 900, calm = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: calm ? 'reduce' : 'no-preference' });
  await ctx.addInitScript(([tok, ls, lg]) => {
    try {
      for (const [k, v] of Object.entries({ ...ls, tifo_lang_v1: lg })) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
      localStorage.setItem('tifo_token_v1', tok);
    } catch { /* */ }
  }, [who.token, LS, lang]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${p.url()}: ${String(e.message).slice(0, 200)}`));
  await p.goto(`${base}/app?project=${who.design}&e2e=1`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await waitFor(p, () => !!window.__tifo && !!document.getElementById('post-tifo') && !!document.getElementById('rail-anim'), null, 120000);
  await waitFor(p, () => /wall$/.test(document.getElementById('doc-title')?.value || ''), null, 30000);
  await p.waitForTimeout(2500); // the editor wires its buttons a moment after it shows
  await p.evaluate(() => document.getElementById('post-tifo')?.click());
  const block = await waitFor(p, () => !!document.querySelector('[data-post-sheet] .pp2 .pp2-sum'), null, 60000);
  return { ctx, p, block };
};
const look = (p) => p.evaluate(() => {
  const card = document.querySelector('[data-post-sheet] .pm-card');
  const kids = [...card.children];
  const body = card.querySelector('.pp2-body');
  const sum = card.querySelector('.pp2-sum');
  return {
    bodyHidden: body.hidden, expanded: sum.getAttribute('aria-expanded'),
    order: kids.indexOf(card.querySelector('.pm-actions')) < kids.indexOf(card.querySelector('.pp2')),
    focusOnCard: document.activeElement === card,
    see: !!body.querySelector('[data-act="see"]'), canvas: !!body.querySelector('canvas.pp2-film'),
    note: body.querySelector('.pp2-see .pp2-note')?.textContent ?? '',
    wide: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  };
});
const played = (p, ms) => waitFor(p, () => {
  const b = document.querySelector('[data-post-sheet] .pp2-body');
  const note = b?.querySelector('.pp2-see .pp2-note')?.textContent ?? '';
  // The note while it is being made ends in an ellipsis: wait for the one that says the film is playing.
  return !!b?.querySelector('canvas.pp2-film') && /small preview|معاينة/.test(note) && !note.includes('…');
}, null, ms);

// =====================================================================
console.log('\n— PRO_POST_OPEN on —');
{
  const st = (await api(B, '/api/pro', null)).json;
  check('the server says the row starts open', st?.offer?.post === true && st.offer.postOpen === true, JSON.stringify(st?.offer));
  const boss = { 'x-ai-unlock': (await api(B, '/api/ai/unlock', null, { method: 'POST', body: JSON.stringify({ password: ADMIN_PW }) })).json?.token };
  const adm = (await api(B, '/api/admin/pro', null, { headers: boss })).json;
  check('/admin reads the switch as on', adm?.settings?.postOpen === true && adm.settings.postOffers === true, JSON.stringify(adm?.settings));

  const fan = await account(B, 'po_fan');
  for (const [lang, w, h, name] of [['en', 1440, 900, 'open-en-desktop'], ['ar', 390, 844, 'open-ar-phone']]) {
    const { ctx, p, block } = await sheet(B, fan, { lang, w, h });
    const s = block ? await look(p) : null;
    check(`${name}: the row is open with nothing pressed, under the sheet's own buttons`, !!s && !s.bodyHidden && s.expanded === 'true' && s.order && s.see, JSON.stringify(s));
    check(`${name}: focus stays on the sheet`, !!s && s.focusOnCard);
    // The row is under the sheet's own buttons, often below the fold: nothing is made until the fan gets to it.
    await p.waitForTimeout(3000);
    const inView = block ? await p.evaluate(() => { const r = document.querySelector('[data-post-sheet] .pp2-see').getBoundingClientRect(); const c = document.querySelector('[data-post-sheet] .pm-card').getBoundingClientRect(); return r.top >= c.top && r.bottom <= c.bottom; }) : false;
    const early = block ? await look(p) : null;
    check(`${name}: nothing is made while the row is out of sight`, !!early && (inView || !early.canvas), `in view when the sheet opens: ${inView}`);
    await p.evaluate(() => document.querySelector('[data-post-sheet] .pp2-see')?.scrollIntoView({ block: 'center' }));
    const ok = block && await played(p, 120000);
    const after = block ? await look(p) : null;
    // A machine with no way to draw the film says so in the same place: that is the film's own limit, not this change's.
    const cannot = !!after && /could not be made|ما قدرنا/.test(after.note);
    check(`${name}: the fan's own film plays by itself`, ok || cannot, JSON.stringify(after) + (cannot ? ' (this machine cannot draw the film)' : ''));
    check(`${name}: nothing is wider than the page`, !!after && !after.wide);
    if (SHOTS) { await p.waitForTimeout(1200); await p.screenshot({ path: join(SHOTS, `${name}.png`) }); }
    // The row still closes and opens by hand.
    await p.evaluate(() => document.querySelector('[data-post-sheet] .pp2-sum')?.click());
    const shut = await look(p);
    check(`${name}: pressing the row closes it`, shut.bodyHidden && shut.expanded === 'false');
    await ctx.close();
  }

  {
    const { ctx, p, block } = await sheet(B, fan, { calm: true });
    await p.evaluate(() => document.querySelector('[data-post-sheet] .pp2-see')?.scrollIntoView({ block: 'center' }));
    await p.waitForTimeout(4000);
    const s = block ? await look(p) : null;
    check('reduced motion: the row is open and nothing plays until the button is pressed', !!s && !s.bodyHidden && s.see && !s.canvas && s.note === '', JSON.stringify(s));
    await ctx.close();
  }

  {
    const member = await account(B, 'po_member');
    const got = (await api(B, '/api/pro/gift/accept', member.token, { method: 'POST', body: '{}' })).status;
    const { ctx, p, block } = await sheet(B, member);
    await p.waitForTimeout(3000);
    const s = block ? await look(p) : null;
    check('a fan whose Pro is running gets the row closed, as before', got === 200 && !!s && s.bodyHidden && s.expanded === 'false' && !s.canvas, JSON.stringify({ got, s }));
    await ctx.close();
  }
}

// =====================================================================
console.log('\n— PRO_POST_OPEN off —');
{
  const st = (await api(OFF, '/api/pro', null)).json;
  check('the server does not say it', st?.offer?.post === true && st.offer.postOpen === undefined, JSON.stringify(st?.offer));
  const fan = await account(OFF, 'po_off');
  const { ctx, p, block } = await sheet(OFF, fan);
  await p.waitForTimeout(4000);
  const s = block ? await look(p) : null;
  check('the row is closed and nothing plays', !!s && s.bodyHidden && s.expanded === 'false' && !s.canvas, JSON.stringify(s));
  await p.evaluate(() => document.querySelector('[data-post-sheet] .pp2-sum')?.click());
  const opened = await look(p);
  check('pressing it opens it, as before', !opened.bodyHidden && opened.see && !opened.canvas);
  await ctx.close();
}

check('no page errors', errs.length === 0, errs.join(' | ').slice(0, 400));
await browser.close();
stop();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
