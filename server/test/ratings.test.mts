/**
 * 28 Nov 2026: no new 7 days for now (PRO_GIFT_PAUSE), and what an account
 * rates Pro once it has ended (PRO_RATINGS, PRO_RATINGS_SHOW).
 *
 * Adversarial where a promise or the site's word is. It tries to get a gift
 * while they are paused (a new account, an old offer, the Accept button), and
 * checks a gift already running is left alone. It tries to rate without ever
 * having had Pro, with stars that are not stars, with markup in the words; to
 * get words onto the site without their writer's tick or without the admin's
 * yes; and to have an average shown from too few answers. Everything is off
 * by default, and that is checked first.
 *
 * Runs on the memory stores, and the rating store again on Postgres when
 * DATABASE_URL is set.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { generateSeatMap } from '../../src/core/seatmap';
import { DEFAULT_TEMPLATE } from '../../src/core/template';
import { MemoryAiEventsRepository, MemoryAiUsageRepository, MemoryAuthRepository, MemoryDesignRepository, MemoryEventsRepository, MemoryLeadsRepository } from '../src/memoryRepo';
import { MemorySocialRepository } from '../src/memorySocial';
import { buildApp, type TemplateInfo } from '../src/routes';
import { MemoryProRepository, PgProRepository } from '../src/proRepo';
import { ProService, RATING_ASK_DAYS, RATING_COMMENT_MAX, RATING_MIN_SHOWN, rateInput, type ProAccount } from '../src/pro';
import { payLegal } from '../src/payments';
import { giftMailsOn, giftPauseOn, ratingsOn, ratingsShowOn } from '../src/proPlan';

const DAY = 24 * 3600_000;
const T0 = new Date('2026-12-01T09:00:00Z');
const LIVE = { PRO_MODE: 'on' };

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

function world(env: Record<string, string>, o: { saved?: number } = {}) {
  const state = { now: new Date(T0) };
  const names = new Map<string, string>();
  const repo = new MemoryProRepository((id) => names.get(id) ?? null);
  const pro = new ProService(repo, { now: () => state.now, savedDesigns: async () => o.saved ?? 0, env });
  const person = (name: string): ProAccount => {
    const p = { id: randomUUID(), username: name, email: `${name}@example.test`, emailVerified: true };
    names.set(p.id, name);
    return p;
  };
  const forward = (ms: number) => { state.now = new Date(state.now.getTime() + ms); };
  return { state, repo, pro, person, forward };
}

// ------------------------------------------------------ 1. the settings ---
{
  assert.deepEqual([giftPauseOn({}), ratingsOn({}), ratingsShowOn({})], [false, false, false], 'all three are off until set');
  assert.deepEqual([giftPauseOn({ PRO_GIFT_PAUSE: 'on' }), giftPauseOn({ PRO_GIFT_PAUSE: 'yes' })], [true, false], 'only "on" is on');
  // The pause does not switch the running gifts' emails off.
  assert.equal(giftMailsOn({ PRO_GIFT_MAILS: 'on', PRO_AUTO_GIFT: 'on', PRO_GIFT_PAUSE: 'on' }), true);
  console.log('ratings.test: the settings checked');
}

// ---------------------------------------------------- 2. the gift pause ---
{
  const AUTO = { ...LIVE, PRO_AUTO_GIFT: 'on' };
  const w = world(AUTO);
  // Before the pause: a gift starts by itself.
  const early = w.person('early');
  assert.equal((await w.pro.giftFor(early)).state, 'active');
  // An offer made earlier and never started.
  const waiting = w.person('waiting');
  await w.repo.offerGift(waiting.id, new Date(T0.getTime() - 3 * DAY));

  // The same stores, now paused.
  const paused = new ProService(w.repo, { now: () => w.state.now, savedDesigns: async () => 3, env: { ...AUTO, PRO_GIFT_PAUSE: 'on' } });
  const late = w.person('late');
  for (let i = 0; i < 3; i++) assert.deepEqual(await paused.giftFor(late), { state: 'none' }, 'a new account is given nothing while gifts are paused');
  assert.equal(await w.repo.gift(late.id), null, 'and no offer is even made for it');
  assert.deepEqual(await paused.giftFor(waiting), { state: 'none' }, 'an old offer does not start, and is not shown');
  assert.deepEqual(await paused.acceptGift(waiting), { ok: false, reason: 'not_eligible' }, 'nor can it be accepted');
  assert.deepEqual(await paused.acceptGift(late), { ok: false, reason: 'not_eligible' });
  assert.equal((await w.repo.allPasses(waiting.id)).length + (await w.repo.allPasses(late.id)).length, 0, 'no pass was made');

  // The gift that was running keeps running, to its own end, and then says it ended.
  const still = await paused.giftFor(early);
  assert.ok(still.state === 'active' && still.auto === true, JSON.stringify(still));
  assert.equal((await paused.plan(early.id)).plan, 'gift');
  w.forward(7 * DAY + 1000);
  const over = await paused.giftFor(early);
  assert.ok(over.state === 'used' && over.endCard === true, 'its end card is still shown');
  assert.equal((await paused.plan(early.id)).plan, 'free');

  // The old Accept gift (the automatic one off) is paused the same way.
  const old = world({ ...LIVE, PRO_GIFT_PAUSE: 'on' }, { saved: 2 });
  assert.deepEqual(await old.pro.giftFor(old.person('old_saved')), { state: 'none' });

  // The pause taken off: the gift is back as it was.
  assert.equal((await w.pro.giftFor(late)).state, 'active', 'without the pause the account gets its days');

  // /legal: the promise of the days goes while paused; what is kept about days already given stays.
  const html = readFileSync(new URL('../../legal.html', import.meta.url), 'utf8');
  const on = payLegal(html, true, false, { gift: { days: 7, mails: true } });
  const off = payLegal(html, true, false, { gift: { days: 7, mails: true, paused: true } });
  assert.ok(/<b>The 7 free days\.<\/b>/.test(on) && /<b>The 7 free days of Pro:<\/b>/.test(on));
  assert.ok(!/<b>The 7 free days\.<\/b>/.test(off), 'nothing promises the days while they are paused');
  assert.ok(/<b>The 7 free days of Pro:<\/b>/.test(off) && /Emails about the free days/.test(off), 'the privacy text about the days already given stays');
  assert.ok(!/data-pay="giftterms"|\{\{giftDays\}\}/.test(on + off));
  assert.ok(!/If you rate Pro/.test(on) && /If you rate Pro/.test(payLegal(html, true, false, { rating: true })) && /لو قيّمت برو/.test(payLegal(html, true, false, { rating: true })));
  console.log('ratings.test: the gift pause checked');
}

// --------------------------------------------- 3. the rating, the rules ---
{
  // What a browser sends, checked.
  for (const bad of [null, {}, { stars: 0 }, { stars: 6 }, { stars: 4.5 }, { stars: '5' }, { stars: NaN }]) assert.equal(rateInput(bad), null, JSON.stringify(bad));
  assert.deepEqual(rateInput({ stars: 5 }), { stars: 5, comment: null, show: false, lang: null });
  assert.deepEqual(rateInput({ stars: 3, comment: '  good \n\n but\tslow ‮ ', show: 'yes', lang: 'ar' }), { stars: 3, comment: 'good but slow', show: false, lang: 'ar' }, 'tidied, and only true is a tick');
  assert.equal(rateInput({ stars: 5, comment: 'x'.repeat(1000), show: true })!.comment!.length, RATING_COMMENT_MAX);
  assert.equal(rateInput({ stars: 5, comment: '   ' })!.comment, null);

  const ON = { ...LIVE, PRO_AUTO_GIFT: 'on', PRO_RATINGS: 'on' };
  const w = world(ON);
  const fan = w.person('rate_fan');
  const free = { plan: 'free' as const, pass: null };
  // Never had Pro: not asked, and cannot rate.
  const never = w.person('rate_never');
  assert.equal(await w.pro.ratingDue(never, free, { state: 'none' }), null);
  assert.deepEqual(await w.pro.rate(never, rateInput({ stars: 5, comment: 'great', show: true })!), { ok: false, reason: 'no_pro' }, 'a rating is only from someone who had Pro');
  assert.deepEqual(await w.repo.ratingCounts(), [0, 0, 0, 0, 0]);

  // While Pro runs: not asked.
  const g = await w.pro.giftFor(fan);
  assert.equal(g.state, 'active');
  assert.equal(await w.pro.ratingDue(fan, await w.pro.plan(fan.id), g), null, 'nobody is asked while Pro is running');
  // It ended: the end card first, the question on the visit after it.
  w.forward(7 * DAY + 1000);
  const ended = await w.pro.giftFor(fan);
  assert.ok(ended.state === 'used' && ended.endCard);
  assert.equal(await w.pro.ratingDue(fan, free, ended), null, 'never with the end card');
  await w.pro.giftEndSeen(fan);
  const after = await w.pro.giftFor(fan);
  assert.deepEqual(await w.pro.ratingDue(fan, free, after), { plan: 'gift' });
  // Shown and put away: not asked again about this pass.
  assert.equal(await w.pro.ratingAsked(fan), true);
  assert.equal(await w.pro.ratingAsked(fan), false);
  assert.equal(await w.pro.ratingDue(fan, free, after), null, 'a question put away is not asked again');
  assert.deepEqual(await w.repo.ratingCounts(), [0, 0, 0, 0, 0], 'being asked is not a rating');
  // A later Pro that ends is asked about, once more.
  await w.repo.grantPass({ userId: fan.id, plan: 'monthly', startsAt: w.state.now, endsAt: new Date(w.state.now.getTime() + 30 * DAY), source: 'admin', createdBy: null });
  assert.equal(await w.pro.ratingDue(fan, await w.pro.plan(fan.id), after), null);
  w.forward(31 * DAY);
  assert.deepEqual(await w.pro.ratingDue(fan, free, after), { plan: 'monthly' });
  // Answered: kept, counted once, and never asked again.
  assert.deepEqual(await w.pro.rate(fan, rateInput({ stars: 4, comment: 'The vertical video is worth it', show: true, lang: 'en' })!), { ok: true });
  assert.equal(await w.pro.ratingDue(fan, free, after), null);
  assert.deepEqual(await w.pro.rate(fan, rateInput({ stars: 5, comment: 'The vertical video is worth it', show: true })!), { ok: true });
  assert.deepEqual(await w.repo.ratingCounts(), [0, 0, 0, 0, 1], 'one account, one rating: the newer one');
  // Too long after: the moment has passed.
  const slow = w.person('rate_slow');
  await w.repo.grantPass({ userId: slow.id, plan: 'monthly', startsAt: new Date(w.state.now.getTime() - 90 * DAY), endsAt: new Date(w.state.now.getTime() - (RATING_ASK_DAYS + 1) * DAY), source: 'admin', createdBy: null });
  assert.equal(await w.pro.ratingDue(slow, free, { state: 'none' }), null);
  // A pass taken back (a refund) is not asked about.
  const refunded = w.person('rate_refunded');
  const rp = await w.repo.grantPass({ userId: refunded.id, plan: 'monthly', startsAt: new Date(w.state.now.getTime() - 5 * DAY), endsAt: new Date(w.state.now.getTime() + 25 * DAY), source: 'payment', createdBy: null });
  await w.repo.revokePass(rp.id, w.state.now);
  assert.equal(await w.pro.ratingDue(refunded, free, { state: 'none' }), null);
  // The switch off: nobody is asked and nothing is kept.
  const offSvc = new ProService(w.repo, { now: () => w.state.now, savedDesigns: async () => 0, env: { ...LIVE } });
  const quiet = w.person('rate_quiet');
  await w.repo.grantPass({ userId: quiet.id, plan: 'monthly', startsAt: new Date(w.state.now.getTime() - 10 * DAY), endsAt: new Date(w.state.now.getTime() - DAY), source: 'admin', createdBy: null });
  assert.equal(await offSvc.ratingDue(quiet, free, { state: 'none' }), null);
  assert.deepEqual(await offSvc.rate(quiet, rateInput({ stars: 1 })!), { ok: false, reason: 'off' });
  assert.deepEqual(await w.pro.ratingDue(quiet, free, { state: 'none' }), { plan: 'monthly' }, 'with it on, the same account is asked');

  // What the site shows: nothing with the switch off, nothing from too few answers, and words only with both yeses.
  assert.equal(await w.pro.ratingsShown(), null, 'PRO_RATINGS_SHOW is off');
  const show = new ProService(w.repo, { now: () => w.state.now, savedDesigns: async () => 0, env: { ...ON, PRO_RATINGS_SHOW: 'on' } });
  assert.equal(await show.ratingsShown(), null, `one rating is not shown: it takes ${RATING_MIN_SHOWN}`);
  const stars = [5, 4, 2, 5];
  const more = stars.map((_, i) => w.person(`rate_more_${i}`));
  for (let i = 0; i < more.length; i++) {
    await w.repo.grantPass({ userId: more[i].id, plan: 'monthly', startsAt: new Date(w.state.now.getTime() - 10 * DAY), endsAt: new Date(w.state.now.getTime() - DAY), source: 'admin', createdBy: null });
    // The second one's words are not for the site: no tick.
    assert.deepEqual(await w.pro.rate(more[i], rateInput({ stars: stars[i], comment: `words ${i}`, show: i !== 1 })!), { ok: true });
  }
  const s1 = (await show.ratingsShown())!;
  assert.deepEqual([s1.count, s1.average, s1.quotes.length], [5, 4.2, 0], 'the average of every answer, the low one included; no words until the admin lets them through');
  assert.equal(await w.repo.ratingApprove(more[1].id, true, w.state.now), false, 'words without their writer\'s tick cannot be shown');
  assert.equal(await w.repo.ratingApprove(more[2].id, true, w.state.now), true);
  assert.equal(await w.repo.ratingApprove(fan.id, true, w.state.now), true);
  const s2 = (await show.ratingsShown())!;
  assert.deepEqual(s2.quotes.map((q) => [q.username, q.stars, q.comment]).sort(), [['rate_fan', 5, 'The vertical video is worth it'], ['rate_more_2', 2, 'words 2']]);
  // New words, or the tick taken off, need the admin's yes again.
  await w.pro.rate(fan, rateInput({ stars: 5, comment: 'Something else entirely', show: true })!);
  assert.deepEqual((await show.ratingsShown())!.quotes.map((q) => q.username), ['rate_more_2'], 'changed words are not shown on the old yes');
  await w.pro.rate(more[2], rateInput({ stars: 2, comment: 'words 2', show: false })!);
  assert.deepEqual((await show.ratingsShown())!.quotes, [], 'the tick taken off takes the words down');
  assert.equal((await show.ratingsShown())!.count, 5);
  console.log('ratings.test: the rating rules checked');
}

// ------------------------------------------------------- 4. the routes ---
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
};
const restore = setEnv(ALL_OFF);
{
  const auth = new MemoryAuthRepository();
  const designs = new MemoryDesignRepository((id) => auth.usernameOf(id));
  const proRepo = new MemoryProRepository((id) => auth.usernameOf(id));
  const app = await buildApp(designs, auth, templates, {
    social: new MemorySocialRepository(designs, auth), leads: new MemoryLeadsRepository(), aiUsage: new MemoryAiUsageRepository(),
    aiEvents: new MemoryAiEventsRepository((id) => auth.usernameOf(id)), events: new MemoryEventsRepository(),
    pro: proRepo, publicUrl: 'https://tifomaker.test', adminUsernames: ['boss_rate'], aiAdminPassword: 'ratings admin password',
  });
  const unlock = (await app.inject({ method: 'POST', url: '/api/ai/unlock', payload: { password: 'ratings admin password' } })).json().token as string;
  const asBoss = { 'x-ai-unlock': unlock };
  const post = (url: string, token: string | null, payload: object = {}) => app.inject({ method: 'POST', url, ...(token ? { headers: bearer(token) } : {}), payload });
  const get = (url: string, token: string | null) => app.inject({ method: 'GET', url, ...(token ? { headers: bearer(token) } : {}) });
  const proOf = async (token: string | null) => (await get('/api/pro', token)).json() as Record<string, any>;
  const hadPro = async (id: string) => proRepo.grantPass({ userId: id, plan: 'monthly', startsAt: new Date(Date.now() - 10 * DAY), endsAt: new Date(Date.now() - DAY), source: 'admin', createdBy: null });

  setEnv({ PRO_MODE: 'on', PRO_AUTO_GIFT: 'on' });
  const fan = await reg(app, auth, 'r_fan');
  await hadPro(fan.id);

  // Everything off: a deploy changes nothing.
  const off = await proOf(fan.token);
  assert.deepEqual([off.rate, off.offer.giftPaused, off.offer.autoGift], [undefined, undefined, true]);
  assert.equal((await post('/api/pro/rating', fan.token, { stars: 5 })).statusCode, 404, 'no rating is taken while the switch is off');
  assert.deepEqual((await get('/api/pro/ratings', null)).json(), { show: false });
  assert.deepEqual(await proRepo.ratingCounts(), [0, 0, 0, 0, 0]);

  // The pause: the pages stop promising the days, and a new account gets none.
  setEnv({ PRO_GIFT_PAUSE: 'on' });
  const out = await proOf(null);
  assert.deepEqual([out.offer.autoGift, out.offer.giftPaused], [undefined, true]);
  const newbie = await reg(app, auth, 'r_newbie');
  const nb = await proOf(newbie.token);
  assert.deepEqual([nb.gift, nb.plan], [{ state: 'none' }, 'free'], 'no gift for a new account while they are paused');
  assert.equal((await post('/api/pro/gift/accept', newbie.token)).statusCode, 409);
  assert.equal((await proRepo.allPasses(newbie.id)).length, 0);

  // The rating: asked once Pro has ended, signed in only, stars only.
  setEnv({ PRO_RATINGS: 'on' });
  assert.deepEqual((await proOf(fan.token)).rate, { plan: 'monthly' });
  assert.equal((await proOf(newbie.token)).rate, undefined, 'an account that never had Pro is not asked');
  for (const url of ['/api/pro/rating', '/api/pro/rating/asked']) assert.equal((await post(url, null, { stars: 5 })).statusCode, 401, `${url} needs a sign-in`);
  for (const bad of [{}, { stars: 0 }, { stars: 9 }, { stars: '5' }, { stars: 2.5 }]) assert.equal((await post('/api/pro/rating', fan.token, bad)).statusCode, 400, JSON.stringify(bad));
  assert.equal((await post('/api/pro/rating', newbie.token, { stars: 5, comment: 'never used it', show: true })).statusCode, 403, 'only an account that has had Pro can rate it');
  assert.equal((await post('/api/pro/rating/asked', fan.token)).statusCode, 200);
  assert.equal((await proOf(fan.token)).rate, undefined, 'put away: not asked again');
  // It can still be answered after being put away. Markup in the words is kept as words.
  const words = '<img src=x onerror=alert(1)> best   export ever';
  assert.equal((await post('/api/pro/rating', fan.token, { stars: 5, comment: words, show: true, lang: 'en' })).statusCode, 200);
  assert.equal((await proRepo.rating(fan.id))!.comment, '<img src=x onerror=alert(1)> best export ever');
  assert.equal((await proOf(fan.token)).rate, undefined);

  // Four more accounts rate, so there is an average to show.
  const others: { token: string; id: string }[] = [];
  for (let i = 0; i < 4; i++) {
    const o = await reg(app, auth, `r_other_${i}`);
    await hadPro(o.id);
    others.push(o);
    assert.equal((await post('/api/pro/rating', o.token, { stars: [4, 5, 1, 4][i], comment: i === 0 ? 'Worth it for the 4K poster' : '', show: i === 0 })).statusCode, 200);
  }
  // Shown only when switched on.
  assert.deepEqual((await get('/api/pro/ratings', null)).json(), { show: false }, 'PRO_RATINGS_SHOW is off');
  setEnv({ PRO_RATINGS_SHOW: 'on' });
  // /admin: the admin's only.
  assert.equal((await get('/api/admin/pro/ratings', fan.token)).statusCode, 403);
  assert.equal((await post('/api/admin/pro/ratings/show', fan.token, { username: 'r_fan', show: true })).statusCode, 403, 'a fan cannot let their own words through');
  const adminList = (await app.inject({ method: 'GET', url: '/api/admin/pro/ratings', headers: asBoss })).json();
  assert.deepEqual([adminList.count, adminList.average, adminList.counts, adminList.asking, adminList.showing, adminList.rows.length], [5, 3.8, [1, 0, 0, 2, 2], true, true, 5]);
  const bossPost = (payload: object) => app.inject({ method: 'POST', url: '/api/admin/pro/ratings/show', headers: asBoss, payload });
  assert.equal((await bossPost({ username: 'r_other_1', show: true })).statusCode, 409, 'no words, nothing to show');
  assert.equal((await bossPost({ username: 'r_nobody', show: true })).statusCode, 404);
  assert.equal((await bossPost({ username: 'r_fan' })).statusCode, 400);
  assert.equal((await bossPost({ username: 'r_other_0', show: true })).statusCode, 200);
  const pub = (await get('/api/pro/ratings', null)).json();
  assert.deepEqual(pub, { show: true, count: 5, average: 3.8, quotes: [{ stars: 4, comment: 'Worth it for the 4K poster', username: 'r_other_0', lang: null }] }, 'the average of all five, and only the words both said yes to');
  assert.ok(!JSON.stringify(pub).includes('onerror'), 'words nobody let through are not sent to anyone');
  assert.equal((await bossPost({ username: 'r_other_0', show: false })).statusCode, 200);
  assert.deepEqual((await get('/api/pro/ratings', null)).json().quotes, [], 'taken down at once');

  // The account's own copy of its data has its rating.
  const mine = (await get('/api/account/export', fan.token)).json();
  assert.deepEqual([mine.pro.rating.stars, mine.pro.rating.mayBeShownWithMyName, mine.pro.rating.shownOnTheSite], [5, true, false]);
  // /admin's switches say all three.
  const admin = (await app.inject({ method: 'GET', url: '/api/admin/pro', headers: asBoss })).json();
  assert.deepEqual([admin.settings.giftPause, admin.settings.ratings, admin.settings.ratingsShow], [true, true, true]);
  await app.close();
  console.log('ratings.test: the routes checked');
}
restore();
setEnv(ALL_OFF);

// ---------------------------------------------------------- 5. Postgres ---
const url = process.env.DATABASE_URL;
if (!url) {
  console.log('ratings.test: Postgres skipped (no DATABASE_URL)');
} else {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  try {
    const repo = new PgProRepository(pool);
    const tag = randomUUID().slice(0, 8);
    const mk = async (name: string): Promise<string> => {
      const r = await pool.query(`INSERT INTO users (username, password_hash, email, email_verified_at) VALUES ($1, 'x', $2, now()) RETURNING id`, [name, `${name}@example.test`]);
      return String(r.rows[0].id);
    };
    const a = await mk(`rate_${tag}_a`);
    const b = await mk(`rate_${tag}_b`);
    const before = await repo.ratingCounts();
    const now = new Date();
    const pass = await repo.grantPass({ userId: a, plan: 'gift', startsAt: new Date(now.getTime() - 8 * DAY), endsAt: new Date(now.getTime() - DAY), source: 'gift', createdBy: null });
    assert.equal(await repo.rating(a), null);
    await repo.ratingAsked(a, pass.id, 'gift', now);
    await repo.ratingAsked(a, pass.id, 'gift', now);
    const asked = (await repo.rating(a))!;
    assert.deepEqual([asked.passId, asked.plan, asked.stars, asked.ratedAt], [pass.id, 'gift', null, null]);
    assert.deepEqual(await repo.ratingCounts(), before, 'being asked is not a rating');
    // The store's own guards.
    await assert.rejects(pool.query('UPDATE pro_ratings SET stars = 6 WHERE user_id = $1', [a]));
    await assert.rejects(pool.query('UPDATE pro_ratings SET comment = $2 WHERE user_id = $1', [a, 'x'.repeat(281)]));
    await repo.putRating(a, { passId: pass.id, plan: 'gift', stars: 4, comment: 'good', showOk: true, lang: 'ar' }, now);
    await repo.putRating(b, { passId: null, plan: null, stars: 2, comment: null, showOk: false, lang: null }, now);
    const after = await repo.ratingCounts();
    assert.deepEqual([after[3] - before[3], after[1] - before[1]], [1, 1]);
    assert.equal(await repo.ratingApprove(b, true, now), false, 'no words and no tick: nothing to show');
    assert.equal(await repo.ratingApprove(a, true, now), true);
    assert.ok((await repo.ratingQuotes(500)).some((q) => q.username === `rate_${tag}_a` && q.comment === 'good' && q.stars === 4 && q.lang === 'ar'));
    // The same words again keep the yes; new words lose it; the tick taken off loses it.
    await repo.putRating(a, { passId: pass.id, plan: 'gift', stars: 5, comment: 'good', showOk: true, lang: 'ar' }, now);
    assert.ok((await repo.rating(a))!.approvedAt, 'the same words keep the admin\'s yes');
    await repo.putRating(a, { passId: pass.id, plan: 'gift', stars: 5, comment: 'better', showOk: true, lang: 'ar' }, now);
    assert.equal((await repo.rating(a))!.approvedAt, null, 'new words need a new yes');
    assert.equal(await repo.ratingApprove(a, true, now), true);
    await repo.putRating(a, { passId: pass.id, plan: 'gift', stars: 5, comment: 'better', showOk: false, lang: 'ar' }, now);
    assert.deepEqual([(await repo.rating(a))!.approvedAt, (await repo.rating(a))!.showOkAt], [null, null]);
    assert.ok((await repo.ratingRows(500)).some((r) => r.username === `rate_${tag}_a` && r.stars === 5));
    // It goes with the account.
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[a, b]]);
    assert.equal(await repo.rating(a), null);
    assert.deepEqual(await repo.ratingCounts(), before);
    console.log('ratings.test: Postgres checked');
  } finally {
    await pool.end();
  }
}
console.log('ratings.test: all assertions passed');
