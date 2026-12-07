/**
 * 1 Dec 2026: what Pro is used for, per account (PRO_USE_LOG).
 *
 * Each export that leaves the site with Pro items, while Pro is running, is
 * counted on the pass by item, and /admin -> Members shows it per account
 * beside the AI the pass took, by kind.
 *
 * Adversarial where the browser's word is taken. It tries to have something
 * counted with the switch off, signed out, on Free, after Pro has ended, with
 * names that are not on the list, with thousands of names, and on a pass that
 * is someone else's; and it checks that nothing but an admin can read the
 * counts. Off by default, and that is checked first.
 *
 * Runs on the memory stores, and the store again on Postgres when
 * DATABASE_URL is set.
 */
import { readFileSync } from 'node:fs';
import { payLegal } from '../src/payments';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { generateSeatMap } from '../../src/core/seatmap';
import { DEFAULT_TEMPLATE } from '../../src/core/template';
import { MemoryAiEventsRepository, MemoryAiUsageRepository, MemoryAuthRepository, MemoryDesignRepository, MemoryEventsRepository, MemoryLeadsRepository } from '../src/memoryRepo';
import { MemorySocialRepository } from '../src/memorySocial';
import { buildApp, type TemplateInfo } from '../src/routes';
import { MemoryProRepository, PgProRepository } from '../src/proRepo';
import { PERK_KEYS, ProService, type ProAccount } from '../src/pro';
import { useLogOn } from '../src/proPlan';

const DAY = 24 * 3600_000;
const T0 = new Date('2026-12-01T09:00:00Z');

function setEnv(vars: Record<string, string | undefined>): () => void {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

// ------------------------------------------------------ 1. the setting ---
{
  assert.equal(useLogOn({}), false, 'off until set');
  assert.deepEqual([useLogOn({ PRO_USE_LOG: 'on' }), useLogOn({ PRO_USE_LOG: ' ON ' }), useLogOn({ PRO_USE_LOG: 'yes' }), useLogOn({ PRO_USE_LOG: '1' })], [true, true, false, false], 'only "on" is on');
  assert.equal(new Set(PERK_KEYS).size, PERK_KEYS.length, 'no item is listed twice');
  assert.ok(PERK_KEYS.every((k) => /^[a-z]{2,24}$/.test(k)), 'every item is a short plain word (schema.sql pro_perk_use.perk)');
  console.log('prouse.test: the setting checked');
}

// ------------------------------------------------------ 2. the service ---
function world(env: Record<string, string>) {
  const state = { now: new Date(T0) };
  const names = new Map<string, string>();
  const repo = new MemoryProRepository((id) => names.get(id) ?? null);
  const pro = new ProService(repo, { now: () => state.now, savedDesigns: async () => 0, env });
  const person = (name: string): ProAccount => {
    const p = { id: randomUUID(), username: name, email: `${name}@example.test`, emailVerified: true };
    names.set(p.id, name);
    return p;
  };
  const give = (a: ProAccount, plan: 'monthly' | 'gift', days: number) =>
    repo.grantPass({ userId: a.id, plan, startsAt: new Date(state.now.getTime() - DAY), endsAt: new Date(state.now.getTime() + days * DAY), source: plan === 'gift' ? 'gift' : 'admin', createdBy: null });
  const forward = (ms: number) => { state.now = new Date(state.now.getTime() + ms); };
  const of = async (a: ProAccount) => (await repo.members(100)).filter((m) => m.userId === a.id);
  return { state, repo, pro, person, give, forward, of };
}
{
  // Off: nothing is kept, whoever asks.
  const off = world({ PRO_MODE: 'on' });
  const a0 = off.person('off_a');
  await off.give(a0, 'monthly', 30);
  assert.equal(await off.pro.perkUsed(a0, ['vertical', 'nomark']), false, 'nothing is counted while the switch is off');
  assert.deepEqual((await off.of(a0))[0].perks, {});
  assert.equal((await off.of(a0))[0].perkLast, null);

  // On, but Pro is not on for anyone (PRO_MODE off): nothing either.
  const dark = world({ PRO_USE_LOG: 'on' });
  const d0 = dark.person('dark_a');
  await dark.give(d0, 'monthly', 30);
  assert.equal(await dark.pro.perkUsed(d0, ['vertical']), false, 'not where Pro itself is off');

  const w = world({ PRO_MODE: 'on', PRO_USE_LOG: 'on' });
  const paid = w.person('paid');
  const gift = w.person('gift');
  const free = w.person('free');
  const paidPass = await w.give(paid, 'monthly', 30);
  const giftPass = await w.give(gift, 'gift', 6);

  // Free: nothing to count it on.
  assert.equal(await w.pro.perkUsed(free, ['vertical']), false, 'an account on Free has no pass to count on');
  assert.deepEqual(await w.of(free), []);

  // What is not a list of known items is dropped.
  for (const bad of [null, undefined, 'vertical', 7, {}, [], [7, null, {}], ['VERTICAL'], ['vertical '], ['<script>'], ['pexp.item.vertical'], ['x'.repeat(40)]]) {
    assert.equal(await w.pro.perkUsed(paid, bad), false, `refused: ${JSON.stringify(bad)}`);
  }
  assert.deepEqual((await w.of(paid))[0].perks, {}, 'nothing was kept from any of those');

  // One export: each item once, however often the browser names it.
  assert.equal(await w.pro.perkUsed(paid, ['vertical', 'nomark', 'vertical', 'nomark', 'made-up', 42]), true);
  assert.deepEqual((await w.of(paid))[0].perks, { vertical: 1, nomark: 1 });
  assert.equal((await w.of(paid))[0].perkLast, T0.toISOString());
  w.forward(2 * 3600_000);
  await w.pro.perkUsed(paid, ['vertical', 'font']);
  await w.pro.perkUsed(paid, ['poster', 'kit', 'credit']);
  const p1 = (await w.of(paid))[0];
  assert.deepEqual(p1.perks, { vertical: 2, nomark: 1, font: 1, poster: 1, kit: 1, credit: 1 });
  assert.equal(p1.perkLast, new Date(T0.getTime() + 2 * 3600_000).toISOString(), 'the last export that carried a Pro item');
  assert.equal(p1.id, paidPass.id);

  // The gift is Pro like any other: counted on its own pass, and nobody else's row moves.
  await w.pro.perkUsed(gift, ['hd']);
  assert.deepEqual((await w.of(gift))[0].perks, { hd: 1 });
  assert.deepEqual((await w.of(paid))[0].perks, p1.perks);
  // The gift's own record for its end card is a different one and is left alone.
  assert.deepEqual((await w.repo.gift(gift.id))?.uses ?? {}, {});

  // Thousands of names in one call: only the list's items exist, so a pass can never hold more rows than the list.
  await w.pro.perkUsed(paid, [...PERK_KEYS, ...Array.from({ length: 5000 }, (_, i) => `x${i}`)]);
  assert.equal(Object.keys((await w.of(paid))[0].perks).length, PERK_KEYS.length);
  // The store's own ceiling on different items, should the list ever be bypassed.
  const direct = w.person('direct');
  const dp = await w.give(direct, 'monthly', 30);
  assert.equal(await w.repo.perkUse(direct.id, dp.id, ['a1', 'a2', 'a3', 'a4'], w.state.now, 2), true);
  assert.deepEqual((await w.of(direct))[0].perks, { a1: 1, a2: 1 }, 'no more different items than the ceiling');
  assert.equal(await w.repo.perkUse(direct.id, dp.id, ['a3'], w.state.now, 2), false);
  // A pass that is someone else's is never counted on.
  assert.equal(await w.repo.perkUse(free.id, paidPass.id, ['vertical'], w.state.now, 99), false, 'not on another account\'s pass');
  assert.equal(await w.repo.perkUse(free.id, randomUUID(), ['vertical'], w.state.now, 99), false, 'not on a pass that does not exist');
  // The account's own data export: every pass together, and nobody else's.
  assert.deepEqual(await w.repo.perksOf(direct.id), { a1: 1, a2: 1 });
  assert.deepEqual(await w.repo.perksOf(free.id), {});
  // /legal says so only while the switch is on, in both languages.
  {
    const html = readFileSync(new URL('../../legal.html', import.meta.url), 'utf8');
    assert.equal((html.match(/<template data-pay="uselog">/g) ?? []).length, 2, 'English and Arabic');
    assert.ok(/What you use Pro for:/.test(payLegal(html, false, false, { useLog: true })) && /وش تستخدم من برو:/.test(payLegal(html, false, false, { useLog: true })));
    assert.ok(!/What you use Pro for:|وش تستخدم من برو:|data-pay="uselog"/.test(payLegal(html, true, false, {})), 'not while nothing is counted');
  }

  // The AI a pass took shows by kind beside it, from the counters that were always kept.
  const hold = await w.pro.plan(paid.id);
  await w.pro.take(paid.id, 'std', hold);
  await w.pro.take(paid.id, 'std', hold);
  await w.pro.take(paid.id, 'critique', hold);
  const p2 = (await w.of(paid))[0];
  assert.deepEqual([p2.used, p2.usedBy], [3, { std: 2, critique: 1 }]);
  // A use on Free is not a pass's use.
  await w.pro.take(free.id, 'std', 'free');
  assert.deepEqual(await w.of(free), []);

  // After Pro ends nothing more is counted, and what was counted stays with the pass.
  w.forward(7 * DAY);
  assert.equal(await w.pro.perkUsed(gift, ['vertical']), false, 'the gift has ended');
  assert.deepEqual((await w.of(gift))[0].perks, { hd: 1 });
  assert.equal(giftPass.id, (await w.of(gift))[0].id);
  // A second pass has its own count.
  w.forward(30 * DAY);
  assert.equal(await w.pro.perkUsed(paid, ['vertical']), false);
  await w.give(paid, 'monthly', 30);
  assert.equal(await w.pro.perkUsed(paid, ['reel']), true);
  const two = await w.of(paid);
  assert.deepEqual(two.find((m) => m.id !== paidPass.id)!.perks, { reel: 1 }, 'the new pass starts from nothing');
  assert.equal(two.find((m) => m.id === paidPass.id)!.perks.vertical, 3, 'the first pass keeps what it counted');
  console.log('prouse.test: the service checked');
}

// ------------------------------------------------------- 3. the routes ---
const templates: TemplateInfo[] = [{ id: DEFAULT_TEMPLATE.id, version: DEFAULT_TEMPLATE.version, name: DEFAULT_TEMPLATE.name, seatCount: generateSeatMap(DEFAULT_TEMPLATE).count }];
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
async function reg(app: FastifyInstance, auth: MemoryAuthRepository, u: string): Promise<{ token: string; id: string }> {
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: u, password: 'quartz-lantern-echo7', email: `${u}@example.test`, acceptedVersion: 'test' } });
  assert.equal(r.statusCode < 300, true, `register ${u}: ${r.body}`);
  const token = (r.json() as { token: string }).token;
  const id = (await app.inject({ method: 'GET', url: '/api/me', headers: bearer(token) })).json().id as string;
  await auth.markEmailVerified(id);
  return { token, id };
}
const ALL_OFF = {
  PRO_MODE: undefined, PRO_PREVIEW_USERS: undefined, PRO_PAYMENTS: undefined, MOYASAR_SECRET_KEY: undefined, PRO_AUTO_GIFT: undefined, PRO_GIFT_MAILS: undefined,
  PRO_POST_OFFERS: undefined, PRO_GIFT_PAUSE: undefined, PRO_RATINGS: undefined, PRO_RATINGS_SHOW: undefined, PRO_THREE_PLANS: undefined, PRO_MATCH_PASS: undefined, PRO_YEAR: undefined,
  PRO_USE_LOG: undefined,
};
const restore = setEnv(ALL_OFF);
{
  const auth = new MemoryAuthRepository();
  const designs = new MemoryDesignRepository((id) => auth.usernameOf(id));
  const proRepo = new MemoryProRepository((id) => auth.usernameOf(id));
  const app = await buildApp(designs, auth, templates, {
    social: new MemorySocialRepository(designs, auth), leads: new MemoryLeadsRepository(), aiUsage: new MemoryAiUsageRepository(),
    aiEvents: new MemoryAiEventsRepository((id) => auth.usernameOf(id)), events: new MemoryEventsRepository(),
    pro: proRepo, publicUrl: 'https://tifomaker.test', adminUsernames: ['boss_use'], aiAdminPassword: 'use log admin password',
  });
  const unlock = (await app.inject({ method: 'POST', url: '/api/ai/unlock', payload: { password: 'use log admin password' } })).json().token as string;
  const asBoss = { 'x-ai-unlock': unlock };
  const post = (url: string, token: string | null, payload: object = {}) => app.inject({ method: 'POST', url, ...(token ? { headers: bearer(token) } : {}), payload });
  const get = (url: string, token: string | null) => app.inject({ method: 'GET', url, ...(token ? { headers: bearer(token) } : {}) });
  const proOf = async (token: string | null) => (await get('/api/pro', token)).json() as Record<string, any>;
  const members = async () => (await app.inject({ method: 'GET', url: '/api/admin/pro/members', headers: asBoss })).json() as Record<string, any>;
  const rowOf = async (name: string) => (await members()).passes.filter((p: { username: string }) => p.username === name);

  setEnv({ PRO_MODE: 'on' });
  const fan = await reg(app, auth, 'u_fan');
  const other = await reg(app, auth, 'u_other');
  await proRepo.grantPass({ userId: fan.id, plan: 'monthly', startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + 20 * DAY), source: 'admin', createdBy: null });

  // Off: the browser is told nothing, the route answers and keeps nothing, /admin says it is off.
  const off = await proOf(fan.token);
  assert.deepEqual([off.plan, off.useLog], ['monthly', undefined], 'nothing is asked of the browser while the switch is off');
  assert.equal((await post('/api/pro/use', fan.token, { perks: ['vertical'] })).statusCode, 200);
  assert.deepEqual((await rowOf('u_fan'))[0].perks, {});
  const m0 = await members();
  assert.deepEqual([m0.useLog, m0.perkKeys], [false, [...PERK_KEYS]]);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/pro', headers: asBoss })).json().settings.useLog, false);

  // On.
  setEnv({ PRO_USE_LOG: 'on' });
  assert.equal((await proOf(fan.token)).useLog, true, 'said to an account whose Pro is running');
  assert.equal((await proOf(other.token)).useLog, undefined, 'not to an account on Free');
  assert.equal((await proOf(null)).useLog, undefined, 'nor to a visitor');
  assert.equal((await post('/api/pro/use', null, { perks: ['vertical'] })).statusCode, 401, 'signed out: refused');
  assert.equal((await post('/api/pro/use', fan.token, { perks: ['vertical', 'nomark', 'kit', 'nonsense'] })).statusCode, 200);
  assert.equal((await post('/api/pro/use', fan.token, { perks: ['vertical'] })).statusCode, 200);
  // The answer is the same whatever was kept: it says nothing about anyone.
  assert.deepEqual((await post('/api/pro/use', other.token, { perks: ['vertical'] })).json(), { ok: true });
  assert.deepEqual((await post('/api/pro/use', fan.token, { perks: 'vertical' })).json(), { ok: true });
  assert.deepEqual((await post('/api/pro/use', fan.token, {})).json(), { ok: true });
  const row = (await rowOf('u_fan'))[0];
  assert.deepEqual(row.perks, { vertical: 2, nomark: 1, kit: 1 });
  assert.equal(typeof row.perkLast, 'string');
  assert.deepEqual(row.usedBy, {});
  assert.deepEqual(await rowOf('u_other'), [], 'an account on Free has no row at all');
  const m1 = await members();
  assert.equal(m1.useLog, true);
  assert.deepEqual(m1.limits.std, [{ period: 'day', limit: 15 }, { period: 'month', limit: 70 }], 'Pro\'s ceilings, for "4 of 70"');
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/pro', headers: asBoss })).json().settings.useLog, true);

  // How close accounts get to their limits: from the counters, Free apart from Pro.
  const hold = { plan: 'free' as const, pass: null };
  const svc = new ProService(proRepo, { savedDesigns: async () => 0 });
  for (let i = 0; i < 2; i++) await svc.take(other.id, 'std', hold);          // 2 of Free's 3 a day
  await svc.take(other.id, 'critique', hold);                                   // 1 of 1 a day
  const third = await reg(app, auth, 'u_third');
  await svc.take(third.id, 'std', hold);                                        // 1 of 3
  const fanHold = await svc.plan(fan.id);
  for (let i = 0; i < 8; i++) await svc.take(fan.id, 'std', fanHold);          // 8 of Pro's 15 a day
  const reach = (await members()).reach as { plan: string; kind: string; period: string; limit: number; accounts: number; reached: number[] }[];
  const at = (plan: string, kind: string, period: string) => reach.find((r) => r.plan === plan && r.kind === kind && r.period === period)!;
  assert.deepEqual([at('free', 'std', 'day').limit, at('free', 'std', 'day').accounts, at('free', 'std', 'day').reached], [3, 2, [2, 1, 0, 0]], 'Free designs: 1 of 3 is a quarter, 2 of 3 is half, nobody reached three');
  assert.deepEqual([at('free', 'std', 'month').limit, at('free', 'std', 'month').reached], [40, [0, 0, 0, 0]]);
  assert.deepEqual([at('free', 'critique', 'day').accounts, at('free', 'critique', 'day').reached], [1, [1, 1, 1, 1]], 'the one review a day, used');
  assert.deepEqual([at('pro', 'std', 'day').limit, at('pro', 'std', 'day').accounts, at('pro', 'std', 'day').reached], [15, 1, [1, 1, 0, 0]], 'Pro is counted apart, against Pro\'s own 15');
  assert.equal(reach.find((r) => r.plan === 'pro' && r.period === 'month'), undefined,'a pass\'s own month is on the list, per pass, not here');
  assert.deepEqual((await rowOf('u_fan'))[0].usedBy, { std: 8 });
  assert.equal((await members()).reachDays, 30);

  // Only an admin reads the counts.
  assert.equal((await get('/api/admin/pro/members', fan.token)).statusCode, 403);
  assert.equal((await get('/api/admin/pro/members', null)).statusCode, 403);
  // The admin page carries the view and the switch.
  const page = (await import('../src/adminPage')) as Record<string, unknown>;
  const src = Object.values(page).filter((v): v is string => typeof v === 'string').join('\n');
  for (const needle of ['What Pro is used for', 'How close accounts get to their limits', 'PRO_USE_LOG', 'memUseTable', 'memReachTable', 'memWhat('])assert.ok(src.includes(needle), `the admin page has ${needle}`);
  await app.close();
  console.log('prouse.test: the routes checked');
}
restore();

// ------------------------------------------------------- 4. Postgres ---
const url = process.env.DATABASE_URL;
if (!url) {
  console.log('prouse.test: Postgres skipped (no DATABASE_URL)');
} else {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  try {
    const repo = new PgProRepository(pool);
    const tag = randomUUID().slice(0, 8);
    const mk = async (name: string): Promise<string> => {
      const r = await pool.query(`INSERT INTO users (username, password_hash, email, email_verified_at) VALUES ($1, 'x', $2, now()) RETURNING id`, [name, `${name}@example.test`]);
      return String(r.rows[0].id);
    };
    const a = await mk(`use_${tag}_a`);
    const b = await mk(`use_${tag}_b`);
    const now = new Date();
    const later = new Date(now.getTime() + 3600_000);
    const pass = await repo.grantPass({ userId: a, plan: 'monthly', startsAt: new Date(now.getTime() - DAY), endsAt: new Date(now.getTime() + 20 * DAY), source: 'admin', createdBy: null });
    const mine = async () => (await repo.members(500)).find((m) => m.id === pass.id)!;
    assert.deepEqual([(await mine()).perks, (await mine()).usedBy, (await mine()).perkLast], [{}, {}, null]);
    assert.equal(await repo.perkUse(a, pass.id, ['vertical', 'nomark'], now, 3), true);
    assert.equal(await repo.perkUse(a, pass.id, ['vertical', 'font', 'poster'], later, 3), true);
    const m = await mine();
    assert.deepEqual(m.perks, { vertical: 2, nomark: 1, font: 1 }, 'a fourth different item does not fit under a ceiling of three');
    assert.equal(m.perkLast, later.toISOString());
    assert.equal(await repo.perkUse(a, pass.id, ['poster'], later, 3), false);
    assert.equal(await repo.perkUse(b, pass.id, ['vertical'], later, 99), false, 'not on another account\'s pass');
    assert.equal(await repo.perkUse(b, randomUUID(), ['vertical'], later, 99), false, 'not on a pass that does not exist');
    assert.equal((await mine()).perks.vertical, 2);
    assert.deepEqual([await repo.perksOf(a), await repo.perksOf(b)], [{ vertical: 2, nomark: 1, font: 1 }, {}]);
    // The AI by kind, from the pass's own months.
    await repo.take(a, 'std', [{ key: `c:${pass.id}:0`, limit: 70 }], 2);
    await repo.take(a, 'polish', [{ key: `c:${pass.id}:0`, limit: 20 }], 1);
    await repo.take(a, 'std', [{ key: 'd:2026-12-01', limit: 15 }], 1);
    const m2 = await mine();
    assert.deepEqual([m2.used, m2.usedBy], [3, { std: 2, polish: 1 }], 'a day counter is not counted twice');
    // The limit table's rows: the day counter, marked as a Pro account's, and never a pass's own month.
    const mineRows = (await repo.counterRows(new Date(now.getTime() - DAY))).filter((r) => r.userId === a);
    assert.deepEqual(mineRows, [{ userId: a, kind: 'std', period: 'd:2026-12-01', used: 1, pro: true }]);
    assert.deepEqual((await repo.counterRows(new Date(Date.now() + DAY))).filter((r) => r.userId === a), [], 'nothing from before the time asked for');
    // The store's own guards.
    await assert.rejects(pool.query('UPDATE pro_perk_use SET n = -1 WHERE pass_id = $1', [pass.id]));
    await assert.rejects(pool.query(`INSERT INTO pro_perk_use (user_id, pass_id, perk, n) VALUES ($1, $2, 'x', 1)`, [a, pass.id]));
    // The counts go with the account.
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[a, b]]);
    assert.equal(Number((await pool.query('SELECT count(*)::int AS n FROM pro_perk_use WHERE pass_id = $1', [pass.id])).rows[0].n), 0);
    console.log('prouse.test: Postgres checked');
  } finally {
    await pool.end();
  }
}

console.log('prouse.test: all assertions passed');
