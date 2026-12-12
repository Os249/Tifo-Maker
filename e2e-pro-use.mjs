/**
 * 1 Dec 2026 in a real browser: what Pro is used for, per account
 * (PRO_USE_LOG; src/ui/proUse.ts, server/src/pro.ts perkUsed).
 *
 *   switch on    a fan whose Pro is running downloads the 4K poster: the
 *                browser names the export's Pro items to /api/pro/use, once,
 *                by their short words; /admin -> Members then shows "What Pro
 *                is used for" with that item, and the fan's own row says what
 *                their pass used, the AI by kind beside the exports;
 *   switch off   the same download names nothing to /api/pro/use, the gift's
 *                own record for its end card still goes as it did, and
 *                /admin says the exports are not being counted.
 *
 * Against real servers on memory stores. No real key, card or email.
 * Self-contained: it boots its own servers (ports 8983 and 8984).
 * Needs a build:   npm run build && node e2e-pro-use.mjs
 * USE_SHOTS=<folder> saves a screenshot of the Members screen.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const PORT = 8983;      // PRO_USE_LOG on
const PORT_OFF = 8984;  // off
const B = `http://127.0.0.1:${PORT}`;
const OFF = `http://127.0.0.1:${PORT_OFF}`;
const ADMIN_PW = 'e2e use log admin password';
const SHOTS = process.env.USE_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const out = { [B]: [], [OFF]: [] };

const boot = (port, base, env) => {
  const s = spawn(process.execPath, ['--import', 'tsx', 'server/src/server.ts'], {
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'development', DATABASE_URL: '', RESEND_API_KEY: '', GEMINI_API_KEY: '', AI_MODEL_PREMIUM: '',
      AI_CLOUDFLARE_ACCOUNT_ID: '', AI_CLOUDFLARE_API_TOKEN: '', AI_ADMIN_PASSWORD: ADMIN_PW, PUBLIC_URL: base,
      PRO_PREVIEW_USERS: '', MOYASAR_SECRET_KEY: '', PRO_PAYMENTS: '', PRO_AUTO_GIFT: '', PRO_GIFT_MAILS: '', PRO_POST_OFFERS: '', PRO_GIFT_PAUSE: '',
      PRO_RATINGS: '', PRO_RATINGS_SHOW: '', PRO_THREE_PLANS: '', PRO_MATCH_PASS: '', PRO_YEAR: '', PRO_MONTHLY_PRICE: '', LAUNCH_JOB: 'off',
      PRO_MODE: 'on', PRO_USE_LOG: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.stdout.on('data', (d) => out[base].push(String(d)));
  s.stderr.on('data', (d) => out[base].push(String(d)));
  return s;
};
const servers = [boot(PORT, B, { PRO_USE_LOG: 'on' }), boot(PORT_OFF, OFF, {})];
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
    // One email at a time, so a later account's code is never read for this one.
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
const bossOf = async (base) => ({ 'x-ai-unlock': (await api(base, '/api/ai/unlock', null, { method: 'POST', body: JSON.stringify({ password: ADMIN_PW }) })).json?.token });
const membersOf = async (base, boss) => (await api(base, '/api/admin/pro/members', null, { headers: boss })).json;

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] }).catch(() => chromium.launch());
const errs = [];
const waitFor = (p, fn, arg = null, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false);
const LS = { tifo_consent_v1: 'essential', tifo_guide_v1: 'done', tifo_onboarded_v1: '1', tifo_news_banners_v1: '1', tifo_news_leagues_v2: '1', tifo_news_grounds_v1: '1', tifo_price_ask_v1: '{"n":2,"until":0}', tifo_banner_tour_v1: '1', tifo_post_nudge_v1: '1', tifo_view_v1: '2d' };

/** Open the editor on a design, download the 4K poster, and hand back what the browser posted about Pro's use. */
const posterExport = async (base, who) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(([tok, ls]) => {
    try {
      for (const [k, v] of Object.entries({ ...ls, tifo_lang_v1: 'en' })) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
      localStorage.setItem('tifo_token_v1', tok);
    } catch { /* */ }
  }, [who.token, LS]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${p.url()}: ${String(e.message).slice(0, 200)}`));
  const posts = [];
  p.on('request', (r) => {
    const m = /\/api\/pro\/(use|gift\/used)$/.exec(new URL(r.url()).pathname);
    if (m && r.method() === 'POST') posts.push({ to: m[1], body: r.postDataJSON() });
  });
  await p.goto(`${base}/app?project=${who.design}&e2e=1`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await waitFor(p, () => !!window.__tifo, null, 120000);
  await waitFor(p, () => /wall$/.test(document.getElementById('doc-title')?.value || ''), null, 30000);
  await p.waitForTimeout(600);
  await p.click('#rail-anim');
  await waitFor(p, () => !!document.getElementById('sx-poster') && !document.getElementById('sx-poster').hidden, null, 30000);
  await p.click('#sx-poster');
  const drawn = await waitFor(p, () => document.querySelector('.qv-preview canvas')?.dataset.ready === '1', null, 240000);
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 300000 }).catch(() => null), p.click('.qv-download')]);
  // The count goes out as the export is asked about, before the picture is made: give it a moment to land.
  await p.waitForTimeout(1500);
  await ctx.close();
  return { drawn, saved: !!dl, name: dl?.suggestedFilename() ?? '', posts };
};

// =====================================================================
console.log('\n— PRO_USE_LOG on —');
{
  const boss = await bossOf(B);
  const fan = await account(B, 'pu_fan');
  const idle = await account(B, 'pu_idle');
  check('the gift starts for both', (await api(B, '/api/pro/gift/accept', fan.token, { method: 'POST', body: '{}' })).status === 200
    && (await api(B, '/api/pro/gift/accept', idle.token, { method: 'POST', body: '{}' })).status === 200);
  const st = (await api(B, '/api/pro', fan.token)).json;
  check('the server says it counts, to an account whose Pro is running', st?.plan === 'gift' && st.useLog === true, JSON.stringify({ plan: st?.plan, useLog: st?.useLog }));
  const before = await membersOf(B, boss);
  check('nothing is counted before anything is exported', before?.useLog === true && before.passes.every((x) => Object.keys(x.perks).length === 0), JSON.stringify(before?.passes?.map((x) => x.perks)));

  const x = await posterExport(B, fan);
  check('the 4K poster downloads', x.drawn && x.saved && /-poster\.png$/.test(x.name), JSON.stringify({ drawn: x.drawn, saved: x.saved, name: x.name }));
  const use = x.posts.filter((q) => q.to === 'use');
  check('the browser names the export\'s Pro items once, by their short words', use.length === 1 && Array.isArray(use[0].body?.perks) && use[0].body.perks.includes('poster') && use[0].body.perks.every((k) => /^[a-z]{2,24}$/.test(k)), JSON.stringify(x.posts));
  check('…and the gift\'s own record for its end card still goes', x.posts.filter((q) => q.to === 'gift/used').length === 1, JSON.stringify(x.posts));
  const after = await membersOf(B, boss);
  const row = after.passes.find((q) => q.username === 'pu_fan');
  check('the server counted it on that fan\'s pass, and on nobody else\'s', row?.perks.poster === 1 && typeof row.perkLast === 'string' && Object.keys(after.passes.find((q) => q.username === 'pu_idle').perks).length === 0, JSON.stringify(after.passes.map((q) => [q.username, q.perks])));

  // /admin -> Members.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${p.url()}: ${String(e.message).slice(0, 200)}`));
  await p.goto(`${B}/admin`, { waitUntil: 'domcontentloaded' });
  await p.evaluate((pw) => { const f = document.querySelector('input[type="password"]'); if (f) { f.value = pw; f.form?.requestSubmit?.(); } }, ADMIN_PW);
  await waitFor(p, () => !!document.querySelector('.tab[data-tab="members"]'));
  await p.evaluate(() => document.querySelector('.tab[data-tab="members"]')?.click());
  const painted = await waitFor(p, () => !!document.getElementById('mem-use') && !!document.getElementById('mem-table'));
  const seen = await p.evaluate(() => ({
    use: [...document.querySelectorAll('#mem-use tbody tr')].map((tr) => [...tr.cells].map((c) => c.innerText.trim())),
    note: document.getElementById('mem-use')?.closest('.scroll')?.previousElementSibling?.innerText ?? '',
    fan: document.querySelector('#mem-table tr[data-user="pu_fan"] .mem-what')?.innerText ?? '',
    idle: document.querySelector('#mem-table tr[data-user="pu_idle"] .mem-what')?.innerText ?? '',
  }));
  check('/admin, Members: "What Pro is used for" lists the 4K poster, one of two gift accounts, once', painted && seen.use.some((r) => r[0] === '4K poster' && /^1\s+50%$/.test(r[1].replace(/\s+/g, ' ')) && r[3] === '1'), JSON.stringify(seen.use));
  check('…and says the exports are being counted', /since PRO_USE_LOG was switched on/i.test(seen.note), seen.note.slice(0, 200));
  check('the fan\'s own row says what their pass used', /4K poster\s*1/.test(seen.fan), seen.fan);
  check('an account that used nothing says so', /nothing yet/i.test(seen.idle), seen.idle);
  await p.evaluate(() => document.querySelector('#mem-table .mem-more[data-user="pu_fan"]')?.click());
  const opened = await waitFor(p, () => /What it used/i.test(document.querySelector('#mem-table')?.innerText ?? ''));
  check('"Passes" shows the same for each pass, with the day of the last Pro export', opened && await p.evaluate(() => /Last Pro export/i.test(document.querySelector('#mem-table').innerText) && !/none counted/i.test(document.querySelector('#mem-table').innerText)));
  await p.evaluate(() => document.querySelector('.tab[data-tab="pro"]')?.click());
  check('/admin, Pro: the switch is listed, and on', await waitFor(p, () => /PRO_USE_LOG\s+on/i.test(document.body.innerText.replace(/\s+/g, ' '))));
  if (SHOTS) {
    await p.evaluate(() => document.querySelector('.tab[data-tab="members"]')?.click());
    await waitFor(p, () => !!document.getElementById('mem-use'));
    await p.screenshot({ path: join(SHOTS, 'admin-members-use.png'), fullPage: true });
  }
  await ctx.close();
}

// =====================================================================
console.log('\n— PRO_USE_LOG off —');
{
  const boss = await bossOf(OFF);
  const fan = await account(OFF, 'po_fan');
  await api(OFF, '/api/pro/gift/accept', fan.token, { method: 'POST', body: '{}' });
  const st = (await api(OFF, '/api/pro', fan.token)).json;
  check('the server asks nothing of the browser', st?.plan === 'gift' && st.useLog === undefined, JSON.stringify({ plan: st?.plan, useLog: st?.useLog }));
  const x = await posterExport(OFF, fan);
  check('the 4K poster downloads as before', x.drawn && x.saved);
  check('nothing is named to /api/pro/use', x.posts.filter((q) => q.to === 'use').length === 0, JSON.stringify(x.posts));
  check('the gift\'s own record still goes, as it did', x.posts.filter((q) => q.to === 'gift/used').length === 1, JSON.stringify(x.posts));
  // Named by hand all the same: answered, and nothing kept.
  check('a count sent anyway is answered and not kept', (await api(OFF, '/api/pro/use', fan.token, { method: 'POST', body: JSON.stringify({ perks: ['vertical'] }) })).status === 200
    && Object.keys((await membersOf(OFF, boss)).passes.find((q) => q.username === 'po_fan').perks).length === 0);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${p.url()}: ${String(e.message).slice(0, 200)}`));
  await p.goto(`${OFF}/admin`, { waitUntil: 'domcontentloaded' });
  await p.evaluate((pw) => { const f = document.querySelector('input[type="password"]'); if (f) { f.value = pw; f.form?.requestSubmit?.(); } }, ADMIN_PW);
  await waitFor(p, () => !!document.querySelector('.tab[data-tab="members"]'));
  await p.evaluate(() => document.querySelector('.tab[data-tab="members"]')?.click());
  check('/admin, Members says the exports are not being counted, and how to switch it on', await waitFor(p, () => /only while PRO_USE_LOG is on, and it is off/i.test(document.body.innerText)));
  await ctx.close();
}

console.log(`\n  ${pass} passed, ${fail} failed`);
console.log('  pageerrors:', errs.length ? errs : 'none');
await browser.close(); stop(); process.exit(fail || errs.length ? 1 : 0);
