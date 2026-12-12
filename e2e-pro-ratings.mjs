/**
 * 28 Nov 2026 in a real browser: no new 7 days for now (PRO_GIFT_PAUSE), the
 * rating sheet once Pro has ended (PRO_RATINGS), and what fans rate Pro on
 * /pro and the home page (PRO_RATINGS_SHOW), with /admin letting words through.
 * Against real servers on memory stores. No real key, card or email.
 *
 * Two servers: one with the three new switches on, one with none of them,
 * where nothing new may show.
 *
 * Self-contained: it boots its own servers. Needs a build:
 *   npm run build && node e2e-pro-ratings.mjs
 * RATE_SHOTS=<folder> also saves screenshots of every screen it checks.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 8975;      // the pause and the ratings on
const PORT_OFF = 8976;  // none of them
const B = `http://127.0.0.1:${PORT}`;
const OFF = `http://127.0.0.1:${PORT_OFF}`;
const ADMIN_PW = 'e2e ratings admin password';
const SHOTS = process.env.RATE_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const out = [];

const boot = (port, env) => {
  const s = spawn(process.execPath, ['--import', 'tsx', 'server/src/server.ts'], {
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'development', DATABASE_URL: '', RESEND_API_KEY: '', GEMINI_API_KEY: '', AI_MODEL_PREMIUM: '',
      AI_CLOUDFLARE_ACCOUNT_ID: '', AI_CLOUDFLARE_API_TOKEN: '', AI_ADMIN_PASSWORD: ADMIN_PW, PUBLIC_URL: `http://127.0.0.1:${port}`,
      PRO_PREVIEW_USERS: '', PRO_CHECKOUT: '', MOYASAR_PUBLISHABLE_KEY: '', MOYASAR_VERIFY: '', PRO_AUTORENEW: '', PRO_AUTORENEW_MADA: '', MOYASAR_PROXY_URL: '',
      MOYASAR_METHODS: '', APPLE_PAY_DOMAIN_ASSOCIATION: '', MOYASAR_WEBHOOK_SECRET: '', MOYASAR_SECRET_KEY: '', PRO_PAYMENTS: '', PRO_AUTO_REFUND: '',
      PRO_LAUNCH_PRICE_UNTIL: '', PRO_PRICE_DISPLAY: '', PRO_DISCOUNT_LICENCE: '', PRO_FOUNDERS_BONUS: 'off',
      PRO_MONTHLY_PRICE: '', PRO_MATCH_PASS: '', PRO_MATCH_PRICE: '', PRO_MATCH_DAYS: '', PRO_GIFT_MAILS: '', PRO_POST_OFFERS: '', PRO_YEAR: '', PRO_THREE_PLANS: '',
      PRO_MODE: 'on', PRO_AUTO_GIFT: 'on', PRO_GIFT_PAUSE: '', PRO_RATINGS: '', PRO_RATINGS_SHOW: '',
      LAUNCH_JOB: 'off', LAUNCH_MAIL_TO_LOG: 'on',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.stdout.on('data', (d) => out.push(String(d)));
  s.stderr.on('data', (d) => out.push(String(d)));
  return s;
};
// On sale (made-up keys of the live shape; nothing is bought here), so /pro is the page a buyer sees.
const SALE = { PRO_PAYMENTS: 'on', MOYASAR_SECRET_KEY: 'sk_live_FAKEfake1234', MOYASAR_PUBLISHABLE_KEY: 'pk_live_FAKEfake1234', PRO_CHECKOUT: 'form', MOYASAR_WEBHOOK_SECRET: 'e2e-webhook-secret-of-some-length', PRO_MONTHLY_PRICE: '9.99' };
const servers = [boot(PORT, { ...SALE, PRO_GIFT_PAUSE: 'on', PRO_RATINGS: 'on', PRO_RATINGS_SHOW: 'on' }), boot(PORT_OFF, {})];
const stop = () => { for (const s of servers) { try { s.kill(); } catch { /* gone */ } } };
process.on('exit', stop);
const up = async (base) => {
  for (let i = 0; i < 160; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
for (const base of [B, OFF]) {
  if (!(await up(base))) { console.error('server never came up\n' + out.join('').slice(-3000)); stop(); process.exit(1); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (path, token, init = {}, base = B) => {
  const r = await fetch(base + path, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers || {}) } });
  return { status: r.status, json: await r.json().catch(() => null), text: null };
};
const codeFor = async (email) => {
  for (let i = 0; i < 60; i++) {
    const mine = out.join('').split('[email:dev] to=').filter((x) => x.startsWith(`${email} |`)).map((x) => /Your TifoMaker code: (\d{6})/.exec(x)).filter(Boolean).pop();
    if (mine) return mine[1];
    await sleep(250);
  }
  return null;
};
const account = async (username, base = B) => {
  const email = `${username}@tifomaker-e2e.org`;
  const r = await api('/api/auth/register', null, { method: 'POST', body: JSON.stringify({ username, password: 'harbor-kite-moss-31', email, acceptedVersion: 'test' }) }, base);
  const token = r.json?.token;
  for (let i = 0; i < 5; i++) {
    const v = await api('/api/auth/verify/code', token, { method: 'POST', body: JSON.stringify({ code: await codeFor(email) }) }, base);
    if (v.status < 300) break;
    if (i === 4) throw new Error(`could not verify ${username}: ${v.status} ${JSON.stringify(v.json)}`);
    await sleep(700);
  }
  return { token, email, username };
};

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { (ok ? pass++ : fail++); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${n}${ok || !x ? '' : '  ' + x}`); };
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }).catch(() => chromium.launch());
const errs = [];
const page = async (token, { lang = 'en', w = 1440, h = 900, scheme = 'light' } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, ...(w < 600 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.addInitScript(([tok, lang]) => {
    try {
      const keys = { tifo_consent_v1: 'essential', tifo_lang_v1: lang, tifo_guide_v1: 'done', tifo_news_banners_v1: '1', tifo_news_leagues_v2: '1', tifo_news_grounds_v1: '1', tifo_price_ask_v1: '{"n":2,"until":0}', tifo_post_nudge_v1: '1' };
      for (const [k, v] of Object.entries(keys)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
      if (tok) localStorage.setItem('tifo_token_v1', tok);
    } catch { /* */ }
  }, [token, lang]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${p.url()}: ${String(e.message).slice(0, 200)}`));
  return { ctx, p };
};
const waitFor = (p, fn, arg = null, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false);
const shot = async (p, name, full = false) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); };
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

const unlock = (await api('/api/ai/unlock', null, { method: 'POST', body: JSON.stringify({ password: ADMIN_PW }) })).json?.token;
const asBoss = { 'x-ai-unlock': unlock };
/** An account that has had Pro: a day of it, given by hand. */
const member = async (username) => {
  const a = await account(username);
  const g = await api('/api/admin/pro/grant', null, { method: 'POST', headers: asBoss, body: JSON.stringify({ username, days: 1 }) });
  if (g.status !== 200) throw new Error(`grant ${username}: ${g.status}`);
  return a;
};

// =====================================================================
console.log('\n— every new switch off: nothing changes —');
{
  const fan = await account('ro_fan', OFF);
  const mine = (await api('/api/pro', fan.token, {}, OFF)).json;
  check('a new verified account still gets its 7 days by itself', mine?.gift?.state === 'active' && mine.plan === 'gift' && mine.offer.autoGift === true && !mine.offer.giftPaused && !mine.rate, JSON.stringify(mine?.gift));
  check('no rating is taken', (await api('/api/pro/rating', fan.token, { method: 'POST', body: JSON.stringify({ stars: 5 }) }, OFF)).status === 404);
  check('nothing is shown', (await api('/api/pro/ratings', null, {}, OFF)).json?.show === false);
  for (const [path, id] of [['/pro', 'pp-rated'], ['/', 'home-rated']]) {
    const { ctx, p } = await page(null);
    await p.goto(OFF + path, { waitUntil: 'networkidle' });
    await p.waitForTimeout(2500);
    check(`${path}: the ratings block is not on the page`, await p.evaluate((id) => { const el = document.getElementById(id); return !!el && el.hidden && !el.children.length; }, id));
    await ctx.close();
  }
  const legal = await fetch(`${OFF}/legal`).then((r) => r.text());
  check('/legal still promises the 7 days, and says nothing of ratings', /<b>The 7 free days\.<\/b>/.test(legal) && !/If you rate Pro/.test(legal));
}

// =====================================================================
console.log('\n— no new 7 days for now —');
{
  const fan = await account('rp_fan');
  const mine = (await api('/api/pro', fan.token)).json;
  check('a new verified account gets no gift and no offer of one', mine?.gift?.state === 'none' && mine.plan === 'free' && !mine.pass, JSON.stringify(mine?.gift));
  check('the Accept route gives nothing either', (await api('/api/pro/gift/accept', fan.token, { method: 'POST', body: '{}' })).status === 409);
  const st = (await api('/api/pro', null)).json;
  check('/api/pro: no page is told to promise the days', !st?.offer?.autoGift && st.offer.giftPaused === true, JSON.stringify(st?.offer));
  const { ctx, p } = await page(fan.token);
  await p.goto(`${B}/pro`, { waitUntil: 'networkidle' });
  await waitFor(p, () => !document.getElementById('pp-plans')?.hasAttribute('aria-busy'));
  await p.waitForTimeout(600);
  const t = await p.evaluate(() => ({
    q: [...document.querySelectorAll('.pp-faq details')].filter((d) => !d.hidden).map((d) => d.querySelector('summary')?.textContent ?? ''),
    sheet: !!document.querySelector('.pro-sheet-backdrop'),
  }));
  check('/pro: the question about the 7 days is gone, the others stay', t.q.length >= 3 && !t.q.some((q) => /7/.test(q) && /gift|free days/i.test(q)), JSON.stringify(t.q));
  check('/pro: no gift sheet opens', !t.sheet);
  await ctx.close();
  const legal = await fetch(`${B}/legal`).then((r) => r.text());
  check('/legal: the days are not promised; what is kept about days already given stays', !/<b>The 7 free days\.<\/b>/.test(legal) && /<b>The 7 free days of Pro:<\/b>/.test(legal));
  check('/legal: says what is kept of a rating, in both languages', /If you rate Pro/.test(legal) && /لو قيّمت برو/.test(legal));
}

// =====================================================================
console.log('\n— the rating sheet, once Pro has ended —');
{
  // The server's own rules for when to ask are in server/test/ratings.test.mts (it needs a clock to move). Here the
  // page is given the answer the server gives after Pro has ended, to see the sheet itself; the rating it sends is real.
  let n = 0;
  for (const [lang, w, h, name] of [['en', 1440, 900, 'rate-en-desktop'], ['ar', 390, 844, 'rate-ar-phone']]) {
    const fan = await member(`rs_fan_${n++}`);
    const { ctx, p } = await page(fan.token, { lang, w, h });
    let asked = 0;
    await p.route('**/api/pro', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.plan = 'free';
      body.pass = null;
      body.rate = { plan: 'monthly' };
      await route.fulfill({ response: res, json: body });
    });
    p.on('request', (r) => { if (/\/api\/pro\/rating\/asked$/.test(r.url())) asked++; });
    await p.goto(`${B}${lang === 'ar' ? '/ar/projects' : '/projects'}`, { waitUntil: 'domcontentloaded' });
    check(`${name}: the sheet opens`, await waitFor(p, () => !!document.querySelector('[data-pro-rate] .pro-sheet')));
    const c = await p.evaluate(() => {
      const s = document.querySelector('[data-pro-rate] .pro-sheet');
      const solid = (el) => { const c = getComputedStyle(el).backgroundColor.match(/\d+/g)?.map(Number) ?? [0, 0, 0, 0]; return c[2] > 150 && c[0] < 90 && (c[3] ?? 1) > 0.5; };
      const stars = [...(s?.querySelectorAll('.pro-rate-star') ?? [])];
      return {
        text: s?.innerText ?? '',
        stars: stars.length, labels: stars.map((l) => l.querySelector('input')?.getAttribute('aria-label') ?? ''),
        sizes: stars.map((l) => Math.round(Math.min(l.getBoundingClientRect().width, l.getBoundingClientRect().height))),
        ticked: [...(s?.querySelectorAll('input') ?? [])].filter((i) => i.checked).length,
        blues: [...(s?.querySelectorAll('a, button') ?? [])].filter(solid).length,
        links: [...(s?.querySelectorAll('a') ?? [])].length,
        later: !!s?.querySelector('[data-act="later"]'), area: !!s?.querySelector('textarea[maxlength="280"]'),
        dir: document.documentElement.dir,
      };
    });
    check(`${name}: five stars, each named and big enough to press`, c.stars === 5 && c.labels.every((l, i) => l.includes(String(i + 1)) && l.includes('5')) && c.sizes.every((x) => x >= 44), JSON.stringify([c.labels, c.sizes]));
    check(`${name}: nothing is picked or ticked for the fan`, c.ticked === 0);
    check(`${name}: one blue button, "Not now" beside it, and nothing to buy`, c.blues === 1 && c.later && c.links === 0 && !/SAR|ريال/.test(c.text), JSON.stringify(c).slice(0, 300));
    check(`${name}: in the page's language`, lang === 'ar' ? c.dir === 'rtl' && /كم نجمة/.test(c.text) && !/[A-Za-z]{4,}/.test(c.text) : /How was Pro\?/.test(c.text) && /Send my rating/.test(c.text), c.text.slice(0, 200));
    check(`${name}: the server is told it was shown`, asked >= 1);
    // Sending with no stars says so and sends nothing.
    await p.click('[data-pro-rate] [data-act="send"]');
    check(`${name}: with no stars it asks for them`, await waitFor(p, () => /\S/.test(document.querySelector('[data-pro-rate] .pro-note')?.textContent ?? ''), null, 5000) && await p.evaluate(() => !!document.querySelector('[data-pro-rate] [data-act="send"]')));
    await p.check('[data-pro-rate] .pro-rate-star:nth-child(4) input', { force: true });
    check(`${name}: four stars light up`, await p.evaluate(() => document.querySelectorAll('[data-pro-rate] .pro-rate-star.on').length === 4));
    // The keyboard moves it, like any radio group.
    await p.focus('[data-pro-rate] .pro-rate-star:nth-child(4) input');
    await p.keyboard.press(lang === 'ar' ? 'ArrowLeft' : 'ArrowRight');
    check(`${name}: the arrow keys change it`, await p.evaluate(() => document.querySelectorAll('[data-pro-rate] .pro-rate-star.on').length === 5));
    await p.fill('[data-pro-rate] textarea', lang === 'ar' ? 'الفيديو الطولي يستاهل' : '<img src=x onerror=alert(1)> The vertical video is worth it');
    await p.check('[data-pro-rate] [data-act="show"]');
    check(`${name}: nothing is wider than the page`, await fits(p));
    await p.waitForTimeout(500);
    await shot(p, name);
    await p.click('[data-pro-rate] [data-act="send"]');
    check(`${name}: it says thanks`, await waitFor(p, () => !!document.querySelector('[data-pro-rate] [data-act="done"]'), null, 10000));
    await shot(p, `${name}-thanks`);
    await p.click('[data-pro-rate] [data-act="done"]');
    check(`${name}: and closes`, await waitFor(p, () => !document.querySelector('[data-pro-rate]'), null, 5000));
    await ctx.close();
  }
  const list = (await api('/api/admin/pro/ratings', null, { headers: asBoss })).json;
  check('the server kept both ratings, with the fans\' ticks', list?.count === 2 && list.rows.every((r) => r.stars === 5 && r.showOk && !r.approved && r.comment), JSON.stringify(list?.rows));
  // "Not now" closes it and nothing is kept as a rating.
  const fan = await member('rs_later');
  const { ctx, p } = await page(fan.token);
  await p.route('**/api/pro', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    Object.assign(body, { plan: 'free', pass: null, rate: { plan: 'monthly' } });
    await route.fulfill({ response: res, json: body });
  });
  await p.goto(`${B}/projects`, { waitUntil: 'domcontentloaded' });
  await waitFor(p, () => !!document.querySelector('[data-pro-rate] [data-act="later"]'));
  await p.click('[data-pro-rate] [data-act="later"]');
  check('"Not now" closes it', await waitFor(p, () => !document.querySelector('[data-pro-rate]'), null, 5000));
  check('and nothing was kept as a rating', (await api('/api/admin/pro/ratings', null, { headers: asBoss })).json?.count === 2);
  await ctx.close();
  // An account that never had Pro cannot rate it.
  const never = await account('rs_never');
  check('an account that never had Pro cannot rate it', (await api('/api/pro/rating', never.token, { method: 'POST', body: JSON.stringify({ stars: 5, comment: 'never had it', show: true }) })).status === 403);
}

// =====================================================================
console.log('\n— what fans rate Pro, on /pro and the home page —');
{
  // Two ratings so far: too few to show.
  check('two ratings are not shown', (await api('/api/pro/ratings', null)).json?.show === false);
  const more = [[4, 'Worth it for the 4K poster', true], [2, 'Too slow on my phone', true], [5, '', false]];
  for (let i = 0; i < more.length; i++) {
    const a = await member(`rd_fan_${i}`);
    const r = await api('/api/pro/rating', a.token, { method: 'POST', body: JSON.stringify({ stars: more[i][0], comment: more[i][1], show: more[i][2], lang: 'en' }) });
    if (r.status !== 200) throw new Error(`rating ${i}: ${r.status}`);
  }
  const pub = (await api('/api/pro/ratings', null)).json;
  check('five ratings: the average of all of them, and no words until the owner lets them through', pub?.show === true && pub.count === 5 && pub.average === 4.2 && pub.quotes.length === 0, JSON.stringify(pub));

  // /admin lets words through.
  {
    const { ctx, p } = await page(null, { w: 1440, h: 1000 });
    await p.goto(`${B}/admin`, { waitUntil: 'domcontentloaded' });
    await p.evaluate((pw) => { const f = document.querySelector('input[type="password"]'); if (f) { f.value = pw; f.form?.requestSubmit?.(); } }, ADMIN_PW);
    await waitFor(p, () => !!document.querySelector('.tab[data-tab="pro"]'));
    await p.evaluate(() => document.querySelector('.tab[data-tab="pro"]')?.click());
    const painted = await waitFor(p, () => document.querySelectorAll('.rate-show').length === 4);
    const t = await p.evaluate(() => document.body.innerText);
    check('/admin, Pro: the three switches and the ratings are on the page', painted && /PRO_GIFT_PAUSE/.test(t) && /PRO_RATINGS_SHOW/.test(t) && /4\.2 out of 5/i.test(t) && /did not allow it|no words/i.test(t), t.slice(0, 200));
    check('/admin: a fan\'s words are shown as words', await p.evaluate(() => !document.querySelector('td img') && /<img src=x/.test(document.body.innerText)));
    for (const name of ['rs_fan_0', 'rd_fan_0', 'rd_fan_1']) {
      await p.click(`.rate-show[data-user="${name}"][data-show="1"]`);
      await waitFor(p, (n) => !!document.querySelector(`.rate-show[data-user="${n}"][data-show="0"]`), name, 10000);
    }
    check('/admin: three are let through, each with a way to take it down', await p.evaluate(() => document.querySelectorAll('.rate-show[data-show="0"]').length === 3));
    await p.evaluate(() => [...document.querySelectorAll('h2')].find((h) => /Ratings/.test(h.textContent))?.scrollIntoView({ block: 'start' }));
    await shot(p, 'admin-ratings');
    await ctx.close();
  }
  const pub2 = (await api('/api/pro/ratings', null)).json;
  check('the words let through are sent, the others are not', pub2?.quotes?.length === 3 && !JSON.stringify(pub2).includes('الفيديو'), JSON.stringify(pub2?.quotes));

  for (const [lang, w, h, scheme, name] of [['en', 1440, 900, 'light', 'en-desktop'], ['ar', 390, 844, 'dark', 'ar-phone-dark'], ['en', 390, 844, 'light', 'en-phone'], ['ar', 1440, 900, 'light', 'ar-desktop']]) {
    {
      const { ctx, p } = await page(null, { lang, w, h, scheme });
      // /pro is one address in both languages: the browser's saved language decides.
      await p.goto(`${B}/pro`, { waitUntil: 'networkidle' });
      const shown = await waitFor(p, () => document.getElementById('pp-rated')?.hidden === false && !!document.querySelector('#pp-rated .pr-quote'), null, 15000);
      const c = await p.evaluate(() => {
        const el = document.getElementById('pp-rated');
        const on = el?.querySelector('.pr-score .pro-stars-on'), off = el?.querySelector('.pr-score .pro-stars-off');
        return {
          text: el?.innerText ?? '', quotes: el?.querySelectorAll('.pr-quote').length ?? 0, imgs: el?.querySelectorAll('img, script').length ?? 0,
          fill: on && off ? on.getBoundingClientRect().width / off.getBoundingClientRect().width : 0,
          label: el?.querySelector('.pr-score .pro-stars')?.getAttribute('aria-label') ?? '', h2: el?.querySelector('h2')?.textContent ?? '',
          // Where a buyer looks: under the price, above the pictures and the questions.
          place: [el, document.getElementById('pp-plans'), document.querySelector('.pp-show'), document.querySelector('.pp-faq')].map((x) => Math.round((x?.getBoundingClientRect().top ?? 0) + scrollY)),
        };
      });
      check(`/pro ${name}: the average, the count and the fans' words`, shown && /4\.2/.test(c.text) && /\b5\b/.test(c.text) && c.quotes === 3 && /@rd_fan_1/.test(c.text) && /Too slow on my phone/.test(c.text), c.text.slice(0, 300));
      check(`/pro ${name}: the stars are filled to the average, and said in words`, Math.abs(c.fill - 0.84) < 0.03 && /4\.2/.test(c.label), JSON.stringify([c.fill, c.label]));
      check(`/pro ${name}: a fan's words are put on the page as words`, c.imgs === 0 && /<img src=x onerror/.test(c.text));
      check(`/pro ${name}: it sits under the price, above the pictures and the questions`, c.place[1] < c.place[0] && c.place[0] < c.place[2] && c.place[0] < c.place[3], JSON.stringify(c.place));
      check(`/pro ${name}: in the page's language`, lang === 'ar' ? /تقييم المشجعين/.test(c.h2) : /What fans rate Pro/.test(c.h2), c.h2);
      check(`/pro ${name}: nothing is wider than the page`, await fits(p));
      await p.evaluate(() => document.getElementById('pp-rated')?.scrollIntoView({ block: 'center' }));
      await p.waitForTimeout(400);
      await shot(p, `pro-${name}`);
      await ctx.close();
    }
    {
      const { ctx, p } = await page(null, { lang, w, h, scheme });
      await p.goto(`${B}${lang === 'ar' ? '/ar/' : '/'}`, { waitUntil: 'domcontentloaded' });
      const shown = await waitFor(p, () => document.getElementById('home-rated')?.hidden === false && !!document.querySelector('#home-rated .pr-line'), null, 20000);
      const c = await p.evaluate(() => {
        const a = document.querySelector('#home-rated .pr-line');
        return { text: a?.innerText ?? '', href: a?.getAttribute('href') ?? '', h: Math.round(a?.getBoundingClientRect().height ?? 0), quotes: document.querySelectorAll('#home-rated .pr-quote').length };
      });
      check(`home ${name}: one row with the average and the count, leading to /pro`, shown && /4\.2/.test(c.text) && c.href === '/pro' && c.h >= 44 && c.quotes === 0, JSON.stringify(c));
      check(`home ${name}: nothing is wider than the page`, await fits(p));
      await p.evaluate(() => document.getElementById('home-rated')?.scrollIntoView({ block: 'center' }));
      await p.waitForTimeout(400);
      await shot(p, `home-${name}`);
      await ctx.close();
    }
  }

  // Taken down in /admin's own way: gone from the site.
  const down = await api('/api/admin/pro/ratings/show', null, { method: 'POST', headers: asBoss, body: JSON.stringify({ username: 'rd_fan_1', show: false }) });
  const pub3 = (await api('/api/pro/ratings', null)).json;
  check('words taken down are gone at once; the average still counts their stars', down.status === 200 && pub3.quotes.length === 2 && pub3.count === 5 && pub3.average === 4.2, JSON.stringify(pub3));
}

console.log('');
check('no page threw an error', errs.length === 0, errs.slice(0, 4).join(' | '));
await browser.close();
stop();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
