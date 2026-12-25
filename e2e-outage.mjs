/**
 * What visitors see when the database goes away and comes back, in a real
 * browser, against a real Postgres that this suite cuts off through a proxy of
 * its own (docs/outages.md).
 *
 *   npm run build && DATABASE_URL=postgres://... node e2e-outage.mjs
 *
 * The database must be one nobody minds writing to. OUTAGE_SHOTS=<folder>
 * saves screenshots there.
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import { chromium } from 'playwright';

if (!process.env.DATABASE_URL) { console.log('outage: skipped (set DATABASE_URL to run)'); process.exit(0); }
const PORT = 8961;
const B = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.OUTAGE_SHOTS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the database's own cable, which can be pulled ----
const target = new URL(process.env.DATABASE_URL);
let cut = false;
const socks = new Set();
const proxy = net.createServer((a) => {
  socks.add(a);
  a.on('error', () => {}).on('close', () => socks.delete(a));
  if (cut) return; // accepts and never answers, as on 24 December 2026
  const b = net.connect(Number(target.port || 5432), target.hostname);
  b.on('error', () => a.destroy()).on('close', () => a.destroy());
  a.on('close', () => b.destroy());
  a.on('data', (d) => { if (!cut) b.write(d); });
  b.on('data', (d) => { if (!cut) a.write(d); });
});
await new Promise((ok) => proxy.listen(0, '127.0.0.1', ok));
const via = new URL(target);
via.hostname = '127.0.0.1';
via.port = String(proxy.address().port);

const out = [];
const iso = (ms) => new Date(Date.now() + ms).toISOString();
let server;
const boot = async (env = {}) => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/src/server.ts'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development', DATABASE_URL: via.href, RESEND_API_KEY: '', GEMINI_API_KEY: '', AI_MODEL_PREMIUM: '', PUBLIC_URL: B, OUTAGE_PROBE_MS: '400', OUTAGE_PUSH_URL: '', SECURITY_ALERT_TO: '', ORIGIN_SECRET: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => out.push(String(d)));
  server.stderr.on('data', (d) => out.push(String(d)));
  for (let i = 0; i < 160; i++) {
    if (await fetch(`${B}/health`).then((r) => r.ok).catch(() => false)) return;
    await sleep(250);
  }
  console.error('server never came up\n' + out.join(''));
  process.exit(1);
};
process.on('exit', () => { try { server.kill('SIGKILL'); } catch { /* gone */ } });
const status = () => fetch(`${B}/api/status`).then((r) => r.json());
const until = async (test, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test().catch(() => false)) return true; return false; };
const pull = async () => { cut = true; return until(async () => (await status()).down.includes('database')); };
const plugIn = async () => { cut = false; for (const s of socks) s.destroy(); return until(async () => (await status()).ok); };

await boot();
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { (ok ? pass++ : fail++); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${n}${ok || !x ? '' : '  ' + x}`); };
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }).catch(() => chromium.launch());
const errs = [];
const open = async (path, { token = null, lang = 'en', w = 1366, h = 860, theme = 'light', wait = 'load' } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...(w < 600 ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(([tok, lang, theme]) => {
    try {
      for (const [k, v] of Object.entries({ tifo_consent_v1: 'essential', tifo_guide_v1: 'done', tifo_view_v1: '2d', tifo_lang_v1: lang, tifo_theme_v1: theme, ...(tok ? { tifo_token_v1: tok } : {}) })) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    } catch { /* */ }
  }, [token, lang, theme]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${path}: ${String(e.message).slice(0, 200)}`));
  await p.goto(`${B}${lang === 'ar' ? '/ar' : ''}${path}`, { waitUntil: wait });
  return p;
};
const waitFor = (p, fn, arg = null, ms = 20000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false);
const strip = (p) => p.evaluate(() => document.querySelector('.outage')?.textContent?.trim() ?? null).catch(() => null);
const hasStrip = (p, words, ms) => waitFor(p, (w) => document.querySelector('.outage')?.textContent?.includes(w), words, ms);
/** Nothing off the screen, and buttons a thumb can hit. */
const fits = (p) => p.evaluate(() => {
  const el = document.querySelector('.outage') ?? document.querySelector('.outage-page');
  if (!el) return 'not there';
  const r = el.getBoundingClientRect();
  const small = [...el.querySelectorAll('button, a')].filter((b) => b.getBoundingClientRect().height < (innerWidth < 600 ? 44 : 24)).length;
  const wide = document.documentElement.scrollWidth - innerWidth;
  return r.left >= -1 && r.right <= innerWidth + 1 && r.height > 20 && !small && wide <= 0 ? '' : JSON.stringify({ l: r.left, r: r.right, h: r.height, small, wide });
});
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const api = async (path, token, init = {}) => {
  const r = await fetch(B + path, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const username = `out_${Date.now().toString(36)}`;
const email = `${username}@tifomaker-e2e.org`;
const token = (await api('/api/auth/register', null, { method: 'POST', body: JSON.stringify({ username, password: 'harbor-kite-moss-31', email, acceptedVersion: 'test' }) })).json?.token;
const mine = async () => (await api('/api/projects', token)).json?.projects ?? [];
const editorReady = (p) => waitFor(p, () => /seats/.test(document.getElementById('stat')?.textContent || ''), null, 90000);
const paint = (p) => p.evaluate(() => {
  const c = document.querySelector('#canvas-host canvas'); const r = c.getBoundingClientRect();
  const ev = (t, x, y) => c.dispatchEvent(new PointerEvent(t, { pointerId: 1, isPrimary: true, bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1, pointerType: 'mouse' }));
  for (const fy of [0.4, 0.45, 0.5, 0.55]) {
    const x0 = r.left + r.width * 0.4, y = r.top + r.height * fy;
    ev('pointerdown', x0, y); for (let i = 0; i < 30; i++) ev('pointermove', x0 + i * 6, y); ev('pointerup', x0 + 180, y);
  }
});

console.log('\n— all well —');
const editor = await open('/app?new=1&template=alawwal-park-26k-rb', { token, wait: 'domcontentloaded' });
check('the editor opens', await editorReady(editor));
check('the new project is in the account', await until(async () => (await mine()).length === 1), out.slice(-3).join(''));
const project = (await mine())[0];
const home = await open('/');
await sleep(1500);
check('no strip while nothing is wrong', (await strip(home)) === null && (await strip(editor)) === null);

console.log('\n— the database goes —');
check('the server knows', await pull());
await paint(editor);
await editor.click('#save-top');
check('the editor says the work is being kept', await hasStrip(editor, 'your work is being kept in this browser'), await strip(editor));
check('and says nothing about a failed save beside it', await editor.evaluate(() => !/failed|busy/i.test(document.getElementById('message')?.textContent ?? '')));
check('the strip fits the editor', (await fits(editor)) === '', await fits(editor));
check('the canvas is still there under it', await editor.evaluate(() => document.querySelector('#canvas-host canvas').getBoundingClientRect().height > 300));
await shot(editor, 'editor-en');
const dl = editor.waitForEvent('download', { timeout: 10000 }).catch(() => null);
await editor.click('.outage-act');
check('Download a copy gives the file', /\.tifo$/.test((await dl)?.suggestedFilename() ?? ''));
const late = await open('/app?new=1&template=alawwal-park-26k-rb', { token, w: 390, h: 844 });
check('an editor opened during it offers the copy too', await waitFor(late, () => Boolean(document.querySelector('.outage .outage-act')), null, 60000), await strip(late));
await late.context().close();

for (const [path, o] of [['/', {}], ['/community', { lang: 'ar', w: 390, h: 844 }], ['/community', { theme: 'dark' }], ['/projects', { token }], ['/pro', { lang: 'ar' }], ['/account', { token, w: 390, h: 844 }], ['/events', {}], ['/clubs', {}]]) {
  const t0 = Date.now();
  const p = await open(path, o);
  const took = Date.now() - t0;
  const name = `${path === '/' ? 'home' : path.slice(1)}-${o.lang ?? 'en'}-${o.w ?? 1366}${o.theme ? '-' + o.theme : ''}`;
  check(`${name}: says so`, await hasStrip(p, o.lang === 'ar' ? 'المشكلة من عندنا' : "Part of Tifo Maker isn't working"), await strip(p));
  check(`${name}: opens without waiting for it (${took} ms)`, took < 4000);
  check(`${name}: fits`, (await fits(p)) === '', await fits(p));
  if (o.token) check(`${name}: does not offer Sign up to someone signed in`, await p.evaluate(() => { const b = document.getElementById('auth-btn'); return !b || getComputedStyle(b).visibility === 'hidden'; }));
  if (path === '/account') check('account: does not say the session is over', await p.evaluate(() => document.getElementById('ac-gate')?.hidden !== false));
  await shot(p, name);
  if (path !== '/projects') await p.context().close();
  else home.projects = p;
}

const own = await open(`/app?project=${project.id}`, { token, wait: 'domcontentloaded' });
check('a project that cannot be read: not "deleted", and still at its address', await waitFor(own, () => /doesn't mean the project was deleted/.test(document.body.textContent)) && own.url().includes(project.id), own.url());
check('with no second message over it', (await strip(own)) === null);
await shot(own, 'own-project');
const shared = await open(`/t/${project.id}`, { lang: 'ar', w: 390, h: 844 });
check('a shared tifo: not "gone"', await waitFor(shared, () => /ما نقدر نفتح هذا التيفو/.test(document.body.textContent)));
check('it fits a phone', (await fits(shared)) === '', await fits(shared));
await shot(shared, 'shared-ar');

console.log('\n— and comes back —');
check('the server knows', await plugIn());
check('the editor saves by itself and says so', await hasStrip(editor, 'your tifo is saved to your account', 40000), await strip(editor));
await shot(editor, 'editor-saved');
check('the save reached the account', await until(async () => Date.parse((await mine()).find((x) => x.id === project.id)?.updatedAt) > Date.parse(project.updatedAt)));
check('then the strip goes', await waitFor(editor, () => !document.querySelector('.outage')));
check('My projects opens itself again with the project in it', await waitFor(home.projects, () => !!document.querySelector('.pj-card') && !document.querySelector('.outage'), null, 40000));
check('so does the project', await editorReady(own), await own.evaluate(() => `${location.href} ${document.body.innerText.slice(0, 300)}`).catch(String));
check('a tifo that really is private still says so', await waitFor(shared, () => /خاص/.test(document.body.textContent), null, 40000));

console.log('\n— said ahead, and after —');
server.kill();
await sleep(1500);
await boot({ OUTAGE_NOTE: '2026-12-24T17:18+03:00/2026-12-25T09:15+03:00/2099-01-01T00:00Z' });
const note = await open('/', { w: 390, h: 844 });
check('the note after an outage, in Saudi time', await hasStrip(note, 'was down from Thursday 5:18 PM to Friday 9:15 AM, Saudi time'), await strip(note));
check('it fits', (await fits(note)) === '', await fits(note));
await shot(note, 'note-en');
const noteAr = await open('/', { lang: 'ar' });
check('and in Arabic', await hasStrip(noteAr, 'من الخميس 5:18 مساءً إلى الجمعة 9:15 صباحًا بتوقيت السعودية'), await strip(noteAr));
await shot(noteAr, 'note-ar');
await note.click('.outage-x');
await note.reload();
await sleep(2500);
check('closed once, it stays closed', (await strip(note)) === null);
server.kill();
await sleep(1500);
await boot({ PLANNED_WORK: `${iso(3600e3)}/${iso(5400e3)}` });
const planned = await open('/community', { lang: 'ar', w: 390, h: 844 });
check('planned work is announced', await hasStrip(planned, 'عندنا صيانة'), await strip(planned));
await shot(planned, 'planned-ar');

check('no page threw', errs.length === 0, errs.join(' | '));
console.log(`\noutage: ${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
proxy.close();
process.exit(fail ? 1 : 0);
