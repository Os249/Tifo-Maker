/**
 * /admin's calendar, day view and new layout, end to end in a browser.
 *
 * The figures themselves are checked in server/test/days.test.mts. Here the
 * two answers are made up (page.route), so that every state is on the screen:
 * a quiet day, a busy one, one with a gap, days from before recording began,
 * and today.
 *
 *   - the calendar opens a day, by mouse and by keyboard, and says what each
 *     square means; "not recorded" is never drawn as 0
 *   - the address names the day, survives a reload, and Back returns
 *   - a bar on Today opens its day; the figure on the calendar can be changed
 *   - the CSV holds every day, empty where nothing was recorded
 *   - "Copy for Claude" copies the screen as text
 *   - every screen paints at 1440 and at 390 wide with no sideways scroll,
 *     nothing under 24 px (mouse) or 44 px (touch) to press in the menu, and
 *     no page error
 *
 * Starts its own server on :8979 (in memory) from the built dist.
 * DAYS_SHOTS=dir keeps the pictures.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 8979;
const B = `http://127.0.0.1:${PORT}`;
const PW = 'e2e-admin-days-password';
const OUT = process.env.DAYS_SHOTS || 'preview-out/e2e-admin-days';
mkdirSync(OUT, { recursive: true });

const out = [];
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/server.ts'], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development', DATABASE_URL: '', RESEND_API_KEY: '', AI_ADMIN_PASSWORD: PW },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => out.push(String(d)));
server.stderr.on('data', (d) => out.push(String(d)));
const stop = () => { try { server.kill(); } catch { /* gone */ } };
process.on('exit', stop);
let up = false;
for (let i = 0; i < 90; i++) {
  if (await fetch(`${B}/health`).then((r) => r.ok).catch(() => false)) { up = true; break; }
  await new Promise((r) => setTimeout(r, 500));
}
if (!up) { console.error('server never came up\n' + out.join('')); stop(); process.exit(1); }

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { (ok ? pass++ : fail++); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && x ? '  — ' + x : ''}`); };

// ---- the made-up answers, on the real list of figures ----
const unlock = await fetch(`${B}/api/ai/unlock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) }).then((r) => r.json());
check('the endpoints are closed without the admin', (await fetch(`${B}/api/admin/days`)).status === 403 && (await fetch(`${B}/api/admin/day?day=2026-12-24`)).status === 403);
const real = await fetch(`${B}/api/admin/days`, { headers: { 'x-ai-unlock': unlock.token } }).then((r) => r.json());
const TODAY = '2026-12-25', FIRST = '2026-09-09';
const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const GAP = { from: '2026-12-24T14:18:00.000Z', to: '2026-12-25T06:15:00.000Z', why: 'The database was down (made up for this test).' };
const rowOf = (day) => {
  const n = Math.round((Date.parse(day) - Date.parse(FIRST)) / 864e5);
  const figures = Object.fromEntries(real.metrics.map((m) => [m.key, n < 0 ? null : 0]));
  if (n >= 0) Object.assign(figures, { visitors: 40 + (n * 7) % 90, views: 90 + (n * 13) % 200, bots: 60 + (n * 5) % 80, signups: n % 9, designs: n % 6, income: (n % 4) * 19.99, aiCost: (n % 5) / 10, botVisitors: null, serverErrors: day < '2026-11-25' ? null : 0 });
  if (day === '2026-12-18') Object.assign(figures, { visitors: 612, views: 1840, signups: 31 });
  return { day, partial: day === TODAY, gap: day === '2026-12-24' || day === TODAY, low: day <= '2026-12-10' && n >= 0 ? ['visitors'] : [], figures };
};
const since = { traffic: '2026-09-08T21:04:00.000Z', site: '2026-09-08T21:04:00.000Z', editor: '2026-09-08T21:04:00.000Z', ai: '2026-09-08T21:04:00.000Z', security: '2026-11-24T21:00:00.000Z', shares: '2026-09-08T21:04:00.000Z' };
const answer = { about: 'made up', timezone: 'Asia/Riyadh', generatedAt: `${TODAY}T07:00:00.000Z`, today: TODAY, metrics: real.metrics, since, unreadable: [], tooLow: { keys: ['visitors'], until: '2026-12-11T00:00:00.000Z', why: 'Made up for this test.' } };
const asked = [];
const mock = async (ctx) => {
  await ctx.route(/\/api\/admin\/days\?/, (route) => {
    const q = new URL(route.request().url()).searchParams, from = q.get('from'), to = q.get('to') || TODAY, days = [];
    asked.push(`${from}..${to}`);
    for (let d = from; d <= to; d = plus(d, 1)) if (d <= TODAY) days.push(rowOf(d));
    return route.fulfill({ json: { ...answer, from, to, days, gaps: to >= '2026-12-24' ? [GAP] : [] } });
  });
  await ctx.route(/\/api\/admin\/day\?/, (route) => {
    const day = new URL(route.request().url()).searchParams.get('day'), row = rowOf(day);
    return route.fulfill({ json: { ...answer, ...row, usual: {}, gaps: [], signupsByHour: [{ hour: 21, count: 2 }], steps: [{ name: 'landed', sessions: 30 }], sharedTo: [{ key: 'whatsapp', count: 3 }], plans: [{ key: 'monthly', count: 1, amount: 19.99 }], aiKinds: [], aiReasons: [],
      designs: [{ id: 'a"><img src=x>', title: '<img src=x onerror=alert(1)>', owner: 'fan', views: 5 }],
      traffic: { hourly: [{ hour: 13, views: 20, bots: 4 }, { hour: 14, views: 31, bots: 9 }], sources: [{ key: 'search', visits: 40 }], referrers: [{ key: 'google.com', visits: 40 }], campaigns: [], shared: [], pages: [{ key: '/community', visits: 22 }], devices: [{ key: 'mobile', visits: 50 }], browsers: [], languages: [], countries: [{ key: 'SA', visits: 60 }], botNames: [{ key: 'Google', visits: 9 }, { key: '', visits: 2 }] } } });
  });
};

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }).catch(() => chromium.launch());
const errs = [];
const open = async (w, h, at = '') => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, acceptDownloads: true, ...(w < 600 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
  // The page's own clock says the same day as the answers.
  await ctx.clock.setFixedTime(new Date(`${TODAY}T07:00:00Z`));
  await mock(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
  // The email previews are frames that may run nothing. The clock above is a script Playwright puts in every frame, so
  // it is refused there, and says so: the frames doing their job, not a fault of the page.
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|^Blocked script execution in 'about:(blank|srcdoc)' because the document's frame is sandboxed/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await p.goto(`${B}/admin${at}`, { waitUntil: 'networkidle' });
  await p.fill('#p', PW);
  await p.evaluate(() => document.getElementById('login-form').requestSubmit());
  await p.waitForSelector('#tabs .tab', { state: 'attached', timeout: 30000 });
  await p.waitForSelector('#dash-body h2', { timeout: 30000 });
  return { ctx, p };
};
const wide = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const square = (day) => `.cd[data-day="${day}"]`;

console.log('\n— the calendar, with a mouse —');
{
  const { ctx, p } = await open(1440, 1000, '#days');
  check('it opens on yesterday, the last whole day', (await p.textContent('#day-top h2')) === 'Yesterday, Thursday 24 December 2026', await p.textContent('#day-top h2'));
  check('the outage is said in words, with its hours', /Nothing was recorded from 5:18 PM to midnight/.test(await p.textContent('#day-panel')) && /database was down/.test(await p.textContent('#day-panel')));
  check('and marked on both its days, and no other', await p.evaluate(() => [...document.querySelectorAll('.cd .g')].map((g) => g.parentNode.dataset.day).join()) === '2026-12-24,2026-12-25');
  await p.click(square('2026-12-18'));
  await p.waitForFunction(() => /18 December/.test(document.querySelector('#day-top h2')?.textContent) && !!document.querySelector('#day-panel .row'));
  const day = await p.evaluate(() => ({
    hash: location.hash, on: document.querySelectorAll('.cd[aria-pressed="true"]').length,
    heroes: [...document.querySelectorAll('#day-panel .hero')].map((h) => h.querySelector('.hl').textContent + '=' + h.querySelector('.hv').textContent),
    text: document.getElementById('day-panel').textContent, img: document.querySelectorAll('#day-panel img').length,
    link: document.querySelector('#day-panel td.name a')?.getAttribute('href'), focus: document.activeElement?.getAttribute('data-day'),
  }));
  check('pressing a square opens that day, and the address names it', day.hash === '#days/2026-12-18' && day.on === 1, JSON.stringify([day.hash, day.on]));
  check('people, pages, new accounts and bots first', day.heroes.join() === 'Visitors=612,Page views=1,840,New accounts=31,Bot requests=' + rowOf('2026-12-18').figures.bots, day.heroes.join());
  check('then where they came from, the pages, the bots by name and what was bought', ['Search engines', '/community', 'Saudi Arabia', 'Google', 'Name not kept yet', '30 days of Pro', 'WhatsApp'].every((w) => day.text.includes(w)));
  check('a figure that was not kept says "not recorded"', /Different botsnot recorded/.test(day.text));
  check('a design name is text, never markup, and its link is encoded', day.img === 0 && day.text.includes('<img src=x onerror') && !/[<"]/.test(day.link), day.link);
  check('the square keeps the focus', day.focus === '2026-12-18', day.focus);
  await p.keyboard.press('ArrowUp');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => location.hash === '#days/2026-12-10');
  check('the arrow keys walk the calendar, Enter opens the day', true);
  const low = await p.evaluate(() => ({ hero: document.querySelector('#day-panel .hero .hv').textContent, note: document.getElementById('day-panel').textContent, views: document.querySelectorAll('#day-panel .hero .hv')[1].textContent }));
  check('a day whose visitors read too low says "about", and why', /^about \d/.test(low.hero) && /Visitors read too low on this day\. Made up for this test\./.test(low.note) && !/Pages per visitor/.test(low.note) && !/about/.test(low.views), JSON.stringify([low.hero, low.views]));
  await p.click('[data-step="1"]');
  check('and the arrows beside the date go a day on', (await p.evaluate(() => location.hash)) === '#days/2026-12-11');
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#day-top');
  check('a reload keeps the day', /11 December/.test(await p.textContent('#day-top h2')));

  await p.selectOption('#cal-metric', 'signups');
  check('the calendar can show another figure', /new|account/i.test(await p.getAttribute(square('2026-12-18'), 'aria-label')) && /31/.test(await p.textContent(square('2026-12-18'))), await p.getAttribute(square('2026-12-18'), 'aria-label'));
  for (let i = 0; i < 3; i++) await p.click('[data-month="-1"]');
  const sept = await p.evaluate(() => ({ h: document.querySelector('.calhead h2').textContent, nil: document.querySelector('.cd[data-day="2026-09-05"]').className, say: document.querySelector('.cd[data-day="2026-09-05"]').getAttribute('aria-label'), zero: document.querySelector('.cd[data-day="2026-09-09"]').className, stop: document.querySelector('[data-month="-1"]').disabled }));
  check('a day before anything was recorded is not a zero', sept.h === 'September 2026' && /nil/.test(sept.nil) && /not recorded/.test(sept.say) && /l0/.test(sept.zero), JSON.stringify(sept));
  check('and the calendar stops at the first month there is', sept.stop);

  const [file] = await Promise.all([p.waitForEvent('download'), p.click('#days-csv')]);
  const csv = readFileSync(await file.path(), 'utf8').trim().split('\n'), head = csv[0].split(',');
  const line = (d) => Object.fromEntries((csv.find((l) => l.startsWith(d)) || '').split(',').map((v, i) => [head[i], v]));
  check('the CSV holds every day and every figure', csv.length === 1 + 108 && real.metrics.every((m) => head.includes(m.key)) && line('2026-12-18').visitors === '612', `${csv.length} lines`);
  check('with an empty cell where nothing was recorded, and the gap said', line('2026-10-01').serverErrors === '' && line('2026-12-20').serverErrors === '0' && line('2026-12-24').gap === 'yes', JSON.stringify(line('2026-10-01')));
  await p.click('#copy-page');
  const copied = await p.evaluate(() => navigator.clipboard.readText());
  check('"Copy for Claude" copies the screen as text', /^# TifoMaker admin: Days/.test(copied) && /- Visitors: /.test(copied) && /\| Day \| Visitors/.test(copied) && !/undefined|\[object/.test(copied), copied.slice(0, 200));
  await ctx.close();
}

console.log('\n— from Today, and Back —');
{
  const { ctx, p } = await open(1440, 1000, '#board');
  check('today says "so far" beside a usual day', /so far. A usual day: /.test(await p.textContent('.hero')), await p.textContent('.hero'));
  // Scrolling hides the words over a bar, so the chart is brought into view first.
  await p.locator('.chart button.col[data-day="2026-12-18"]').first().scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await p.hover('.chart button.col[data-day="2026-12-18"]');
  check('a bar says its day and its figure', await p.evaluate(() => !document.getElementById('tip').hidden && /18 December 2026/.test(document.getElementById('tip').textContent) && /612 visitors/.test(document.getElementById('tip').textContent)), await p.textContent('#tip'));
  await p.click('.chart button.col[data-day="2026-12-18"]');
  await p.waitForFunction(() => location.hash === '#days/2026-12-18');
  check('pressing it opens that day', /18 December/.test(await p.textContent('#day-top h2')));
  await p.goBack();
  await p.waitForFunction(() => !!document.querySelector('.todo'));
  check('Back returns to Today', (await p.textContent('#page-head h1')) === 'Today');
  await p.click('.tab[data-tab="traffic"]');
  await p.click('[data-days="7"]');
  await p.waitForFunction(() => document.querySelector('[data-days="7"]').getAttribute('aria-pressed') === 'true' && !document.querySelector('#dash-body').classList.contains('busy'));
  check('the period is picked on the screens it belongs to', await p.evaluate(() => document.querySelectorAll('#dash-body .chart .cols')[0]?.children.length === 7 || /No page views recorded/.test(document.getElementById('dash-body').textContent)));
  await ctx.close();
}

console.log('\n— every screen, wide and narrow —');
const SCREENS = ['board', 'days', 'review', 'feedback', 'traffic', 'funnel', 'pro', 'orders', 'members', 'prices', 'ai', 'events', 'library', 'email', 'security'];
for (const [w, h, name] of [[1440, 1000, 'desktop'], [390, 844, 'phone']]) {
  const { ctx, p } = await open(w, h, '#board');
  const phone = w < 600;
  if (phone) {
    const bar = await p.evaluate(() => [...document.querySelectorAll('#bar button')].map((b) => [b.innerText.trim().split('\n')[0], b.getBoundingClientRect().height, b.getBoundingClientRect().bottom <= innerHeight + 1]));
    check('phone: five places at the bottom, each 44 px or more', bar.length === 5 && bar.every(([, height, seen]) => height >= 44 && seen), JSON.stringify(bar));
    check('phone: the menu is closed', !(await p.isVisible('#tabs')));
  }
  for (const id of SCREENS) {
    if (phone) await p.tap('#menu');
    await p.click(`#tabs .tab[data-tab="${id}"]`);
    await p.waitForTimeout(250);
    const s = await p.evaluate(() => ({ h1: document.querySelector('#page-head h1').textContent, len: document.getElementById('dash-body').textContent.length, bad: /undefined|NaN|\[object/.test(document.getElementById('dash-body').textContent), thin: [...document.querySelectorAll('.chart .col i')].filter((b) => b.getBoundingClientRect().width < 2).length, menu: document.documentElement.classList.contains('menu-open') }));
    const over = await wide(p);
    check(`${name}: ${id} paints and fits the width`, s.len > 40 && !s.bad && !s.thin && over <= 0 && !s.menu, JSON.stringify({ ...s, over }));
    await p.screenshot({ path: `${OUT}/${name}-${id}.png`, fullPage: true });
  }
  if (phone) {
    await p.tap('#bar [data-go="days"]');
    await p.waitForSelector('.cd');
    const cell = await p.evaluate(() => { const r = document.querySelector('.cd[data-day="2026-12-18"]').getBoundingClientRect(); return [r.width, r.height]; });
    check('phone: a day on the calendar is big enough for a thumb', cell[0] >= 40 && cell[1] >= 44, cell.join(' x '));
    await p.tap(square('2026-12-18'));
    await p.waitForFunction(() => /18 December/.test(document.querySelector('#day-top h2')?.textContent));
    check('phone: pressing a day opens it', true);
    await p.tap('#menu');
    check('phone: the menu says it is open', (await p.getAttribute('#menu', 'aria-expanded')) === 'true' && await p.isVisible('#tabs'));
    await p.screenshot({ path: `${OUT}/phone-menu.png` });
    await p.keyboard.press('Escape');
    check('phone: Escape closes it', !(await p.isVisible('#tabs')));
  }
  await ctx.close();
}

check('no page errors', errs.length === 0, [...new Set(errs)].slice(0, 4).join(' | '));
await browser.close();
stop();
console.log(`\nadmin days: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
