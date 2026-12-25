// Pictures of /admin on made-up data. Temporary, never merged.
import { spawn, execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
const B = 'http://127.0.0.1:4801', PW = 'demo-password-for-pictures';
mkdirSync('pictures', { recursive: true });
const s = spawn(process.execPath, ['--import', 'tsx', 'server/src/server.ts'], { env: { ...process.env, PORT: '4801', NODE_ENV: 'development', AI_ADMIN_PASSWORD: PW, PRO_MODE: 'on', PRO_PAYMENTS: 'on' }, stdio: 'inherit' });
for (let i = 0; i < 90; i++) { if (await fetch(B + '/health').then((r) => r.ok).catch(() => false)) break; await new Promise((r) => setTimeout(r, 500)); }
await new Promise((r) => setTimeout(r, 6000));
execSync('psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f tmp-seed.sql', { stdio: 'inherit' });
const browser = await chromium.launch();
for (const [name, w, h] of [['desktop', 1440, 900], ['tablet', 900, 1100], ['phone', 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, timezoneId: 'Asia/Riyadh', deviceScaleFactor: name === 'phone' ? 2 : 1, ...(name === 'phone' ? { isMobile: true, hasTouch: true } : {}) });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGEERROR', name, e.message));
  await p.goto(B + '/admin'); await p.screenshot({ path: `pictures/${name}-login.jpg`, type: 'jpeg', quality: 72 });
  await p.fill('#p', PW); await p.evaluate(() => document.getElementById('login-form').requestSubmit()); await p.waitForSelector('.heroes');
  for (const id of ['board', 'days', 'days/2026-12-18', 'days/2026-12-24', 'traffic', 'funnel', 'pro', 'orders', 'members', 'ai', 'review', 'feedback', 'library', 'security', 'email', 'events', 'prices']) {
    await p.evaluate((x) => { location.hash = x; }, id); await p.waitForTimeout(900);
    const f = id.replace('/', '-');
    await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: `pictures/${name}-${f}.jpg`, type: 'jpeg', quality: 72 });
    await p.screenshot({ path: `pictures/${name}-${f}-full.jpg`, type: 'jpeg', quality: 72, fullPage: true });
  }
  if (name === 'desktop') { await p.evaluate(() => { location.hash = 'board'; }); await p.waitForTimeout(500); await p.hover('.chart button.col[data-day="2026-12-18"]'); await p.screenshot({ path: 'pictures/desktop-tip.jpg', type: 'jpeg', quality: 72 }); }
  if (name === 'phone') { await p.tap('#menu'); await p.waitForTimeout(200); await p.screenshot({ path: 'pictures/phone-menu.jpg', type: 'jpeg', quality: 72 }); }
  await ctx.close();
}
await browser.close(); s.kill(); process.exit(0);
