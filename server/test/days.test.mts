/**
 * The figures of each day behind /admin's calendar (server/src/dayStats.ts),
 * and the page that shows them.
 *
 * What has to hold: a day is a Riyadh day; a figure nobody recorded is null
 * and never 0; the outage of 24 December 2026 is marked on both its days; only
 * an admin gets an answer; and nothing in an answer names a person.
 *
 *   npx tsx server/test/days.test.mts              (memory)
 *   DATABASE_URL=postgres://... npx tsx ...        (adds the real-database part)
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { adminHtml, ADMIN_JS } from '../src/adminPage';
import { addDays, DayStats, gapsBetween, KNOWN_GAPS, METRICS, parseDay, parseRange, PgDayStore, TOO_LOW, type DayStore, type SourceId } from '../src/dayStats';
import { MemoryAiUsageRepository, MemoryAuthRepository, MemoryDesignRepository } from '../src/memoryRepo';
import { buildApp } from '../src/routes';
import { botNameOf, buildVisit, MemoryTrafficRepository, PgTrafficRepository, riyadhDate, riyadhStart, silencesIn, type VisitInput } from '../src/trafficRepo';

const HOUR = 3_600_000;
const at = (iso: string): number => Date.parse(iso);
/** A page view at a moment of our choosing. */
const visit = (iso: string, key: string, over: Partial<VisitInput> = {}): { visit: VisitInput; at: Date } => ({
  at: new Date(iso),
  visit: { visitorKey: key, source: 'direct', path: '/', device: 'mobile', os: 'iOS', browser: 'Safari', lang: 'ar', country: 'SA', isBot: false, ...over } as VisitInput,
});

// ---------------------------------------------------------- 1. dates ---
{
  assert.equal(riyadhDate(at('2026-12-24T20:59:59Z')), '2026-12-24', 'one second before midnight in Riyadh');
  assert.equal(riyadhDate(at('2026-12-24T21:00:00Z')), '2026-12-25', 'midnight in Riyadh is 21:00 UTC');
  assert.equal(new Date(riyadhStart('2026-12-25')).toISOString(), '2026-12-24T21:00:00.000Z');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');

  const now = at('2026-12-25T07:00:00Z');
  assert.deepEqual(parseRange({}, now), { from: '2026-11-26', to: '2026-12-25' }, 'the last 30 days when nothing is said');
  for (const bad of [{ from: 'yesterday' }, { from: '2026-02-30' }, { to: '2026-13-01' }, { from: '2026-12-25', to: '2026-12-01' }, { from: '2026-01-01', to: '2026-12-25' }, { from: ['2026-12-01', '2026-12-02'] }, { from: "2026-12-01' OR 1=1" }])
    assert.ok('error' in parseRange(bad, now), `refused: ${JSON.stringify(bad)}`);
  assert.deepEqual(parseDay('2026-12-25', now), { day: '2026-12-25' });
  assert.ok('error' in parseDay('2026-12-26', now), 'a day that has not started');
  assert.ok('error' in parseDay(undefined, now));
  console.log('days.test: dates');
}

// ------------------------------------- 2. silences and known gaps ---
{
  const h = (n: number): number => at('2026-11-01T00:00:00Z') + n * HOUR;
  assert.deepEqual(silencesIn([h(0), h(1), h(9), h(10)], 4 * HOUR, h(11)).map((s) => s.from), [new Date(h(1)).toISOString()]);
  assert.equal(silencesIn([h(0)], 4 * HOUR, h(6)).length, 1, 'a silence that is still going on');
  assert.equal(silencesIn([], 4 * HOUR, h(6)).length, 0, 'no rows at all is "not recorded", not a gap');
  const known = KNOWN_GAPS[0]!;
  // The same stretch found in the rows is not listed twice.
  const both = gapsBetween([{ from: '2026-12-24T14:17:40.000Z', to: '2026-12-25T06:15:20.000Z' }, { from: '2026-12-20T01:00:00.000Z', to: '2026-12-20T07:00:00.000Z' }], '2026-12-19', '2026-12-25');
  assert.equal(both.length, 2);
  assert.equal(both[0]!.why, null);
  assert.equal(both[1]!.why, known.why);
  assert.equal(gapsBetween([], '2026-12-26', '2026-12-27').length, 0);
  console.log('days.test: gaps');
}

// ----------------------------------- 3. the rules, on a made-up store ---
const fake = (since: Partial<Record<SourceId, string | null>>, rows: Partial<Record<SourceId, Record<string, Record<string, number>>>>, broken: SourceId[] = []): DayStore => ({
  async figures(source) {
    if (broken.includes(source)) throw new Error('relation is on fire');
    return new Map(Object.entries(rows[source] ?? {}));
  },
  async since() {
    return { site: null, editor: null, ai: null, security: null, shares: null, ...since };
  },
  async extras() {
    return { signupsByHour: [], steps: null, sharedTo: [], plans: [], aiKinds: [], aiReasons: [], designs: [] };
  },
});
{
  const traffic = new MemoryTrafficRepository();
  // Recording began on 10 November at 6 PM in Riyadh.
  await traffic.recordMany([visit('2026-11-10T15:00:00Z', 'a')]);
  for (let d = 11; d <= 19; d++) for (let h = 0; h < 24; h += 3) await traffic.recordMany([visit(`2026-11-${d}T${String(h).padStart(2, '0')}:30:00Z`, `p${h}`)]);
  await traffic.recordMany([visit('2026-11-15T22:30:00Z', 'late')]);      // 1:30 AM on the 16th in Riyadh, the UTC day of the 15th
  await traffic.recordMany([visit('2026-11-15T10:00:00Z', 'g', { isBot: true, botName: 'Google' })]);
  const now = at('2026-11-20T01:00:00Z'); // 4 AM on the 20th in Riyadh
  const stats = new DayStats(traffic, fake({ site: '2026-11-12T09:00:00Z', ai: '2026-11-14T09:00:00Z' }, { site: { '2026-11-16': { signups: 3 } }, ai: {} }, ['security']), () => now);
  const r = await stats.days('2026-11-08', '2026-11-20');
  const day = (d: string) => r.days.find((x) => x.day === d)!;
  assert.equal(r.days.length, 13, 'every day of the range has a row, recorded or not');
  assert.equal(r.today, '2026-11-20');

  assert.equal(day('2026-11-08').figures.views, null, 'before page views were kept: not recorded');
  assert.equal(day('2026-11-08').figures.signups, null);
  assert.equal(day('2026-11-10').figures.views, 1);
  assert.equal(day('2026-11-10').partial, true, 'the day recording began is not a whole day');
  assert.equal(day('2026-11-13').figures.signups, 0, 'being recorded, and nobody signed up: 0');
  assert.equal(day('2026-11-11').figures.signups, null, 'the day before accounts were kept');
  assert.equal(day('2026-11-16').figures.signups, 3);
  assert.equal(day('2026-11-13').figures.aiRequests, null, 'each source has its own beginning');
  assert.equal(day('2026-11-15').figures.aiRequests, 0);
  assert.equal(day('2026-11-15').figures.serverErrors, null, 'a source that cannot be read is not a day with none');
  assert.deepEqual(r.unreadable, ['security']);

  // 8 visits per UTC day; the last one of each (21:30 UTC) is already the next day in Riyadh.
  assert.equal(day('2026-11-15').figures.views, 8);
  assert.equal(day('2026-11-16').figures.views, 9, 'the 1:30 AM visit is a page view of the 16th');
  assert.equal(day('2026-11-15').figures.visitors, 9, 'and its visitor counts on the 3 AM to 3 AM day of the 15th');
  assert.equal(day('2026-11-16').figures.visitors, 8);
  assert.equal(day('2026-11-15').figures.bots, 1, 'bots are apart from people');
  assert.equal(day('2026-11-15').figures.botVisitors, 1);
  assert.equal(day('2026-11-20').partial, true, 'today is never whole');

  const early = await new DayStats(traffic, fake({ site: '2026-11-12T09:00:00Z' }, {}), () => at('2026-11-19T22:00:00Z')).days('2026-11-20', '2026-11-20');
  assert.equal(early.days[0]!.figures.visitors, null, 'at 1 AM the 3 AM to 3 AM day has not begun');
  assert.notEqual(early.days[0]!.figures.views, null);

  const one = await stats.day('2026-11-18');
  assert.equal(one.figures.views, 8);
  assert.equal(one.usual.views, 8.2, 'a usual day: the mean of the whole days before it (five of 8, one of 9; the 11th has a silence in it)');
  assert.equal(one.usual.aiCost, 0);
  assert.equal(one.usual.serverErrors, null);
  assert.equal((await stats.day('2026-11-12')).usual.views, null, 'fewer than three whole days before it: no usual day');
  const t = (await stats.day('2026-11-15')).traffic!;
  assert.deepEqual(t.botNames, [{ key: 'Google', visits: 1 }]);
  assert.equal(t.hourly.find((x) => x.hour === 13)!.bots, 1, '10:00 UTC is 1 PM in Riyadh');
  assert.equal(t.sources.reduce((n, s) => n + s.visits, 0), 8, 'the lists hold people only');
  console.log('days.test: null and 0, partial days, 3 AM visitors, a usual day');
}
{
  // The real outage, on both of its days, and not on the ones beside it.
  const traffic = new MemoryTrafficRepository();
  for (let t = at('2026-12-15T00:00:00Z'); t < at('2026-12-28T00:00:00Z'); t += HOUR)
    if (t < at(KNOWN_GAPS[0]!.from) || t > at(KNOWN_GAPS[0]!.to)) await traffic.recordMany([visit(new Date(t).toISOString(), `v${t}`)]);
  const stats = new DayStats(traffic, fake({ site: '2026-09-09T00:00:00Z' }, {}), () => at('2026-12-28T00:00:00Z'));
  const r = await stats.days('2026-12-23', '2026-12-26');
  assert.deepEqual(r.days.map((d) => d.gap), [false, true, true, false]);
  assert.equal(r.gaps.length, 1, JSON.stringify(r.gaps));
  assert.match(r.gaps[0]!.why!, /database was down/i);
  const after = await stats.day('2026-12-27');
  assert.equal(after.gaps.length, 0);
  assert.equal(after.usual.views, 24, 'days with a gap are left out of a usual day');
  assert.equal((await stats.day('2026-12-24')).gaps.length, 1);
  console.log('days.test: the outage of 24 December');
}
{
  // Visitors before the address fix: shown, said to be too low, and never the yardstick for a day counted properly.
  const traffic = new MemoryTrafficRepository();
  for (let t = at('2026-12-10T00:00:00Z'); t < at('2027-01-04T00:00:00Z'); t += HOUR) {
    const people = t < at(TOO_LOW.until) ? 1 : 5;
    await traffic.recordMany(Array.from({ length: people }, (_, i) => visit(new Date(t).toISOString(), `v${t}-${i}`)));
  }
  const stats = new DayStats(traffic, fake({ site: '2026-09-09T00:00:00Z' }, {}), () => at('2027-01-04T00:00:00Z'));
  const r = await stats.days('2026-12-24', '2026-12-27');
  assert.deepEqual(r.days.map((d) => d.low), [['visitors', 'botVisitors'], ['visitors', 'botVisitors'], [], []], 'the 25th is the last day that reads too low');
  assert.equal(r.days[0]!.figures.visitors, 24, 'the figure itself stays as it was recorded');
  assert.match(r.tooLow.why, /Page views, bot requests and accounts are not affected/);
  assert.equal((await stats.day('2026-12-27')).usual.visitors, null, 'only one proper day before it: nothing to compare with');
  const later = await stats.day('2026-12-30');
  assert.equal(later.usual.visitors, 120, 'four proper days, not dragged down by the old ones');
  assert.deepEqual(later.low, []);
  const old = await stats.day('2026-12-20');
  assert.equal(old.usual.visitors, 24, 'and an old day is compared with old days');
  assert.deepEqual(old.low, ['visitors', 'botVisitors']);
  assert.ok((await stats.days('2026-12-01', '2026-12-05')).days.every((d) => d.low.length === 0), 'not recorded is not "too low"');
  for (const k of TOO_LOW.keys) assert.ok(METRICS.some((m) => m.key === k));
  console.log('days.test: days that read too low');
}

// -------------------------------------------------- 4. bots by name ---
{
  const names: [string, string][] = [
    ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Google'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)', 'ChatGPT (OpenAI)'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0)', 'Claude (Anthropic)'],
    ['WhatsApp/2.23.20.0', 'WhatsApp link preview'],
    ['python-requests/2.32.0', 'Scripts'],
    ['', 'No browser named'],
    ['SomethingNew-crawler/9.1 (+https://example.test)', 'Other bots'],
  ];
  for (const [ua, name] of names) assert.equal(botNameOf(ua), name, ua);
  const person = buildVisit({ ip: '203.0.113.9', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1', path: '/', query: {} });
  assert.ok(!person.isBot && !('botName' in person), 'a person is never given a name');
  assert.equal(buildVisit({ ip: '203.0.113.9', ua: names[0]![0], path: '/', query: {} }).botName, 'Google');
  console.log('days.test: bots by name');
}

// --------------------------------------------------- 5. the endpoints ---
const PW = 'days-test-password';
{
  const auth = new MemoryAuthRepository();
  const traffic = new MemoryTrafficRepository();
  await traffic.recordMany([visit(new Date(Date.now() - 26 * HOUR).toISOString(), 'x')]);
  const app = await buildApp(new MemoryDesignRepository((id) => auth.usernameOf(id)), auth, [{ id: 'one', version: 1, name: 'One stand', seatCount: 100 }], { traffic, aiUsage: new MemoryAiUsageRepository(), aiAdminPassword: PW });
  const get = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });
  for (const url of ['/api/admin/days', '/api/admin/day?day=2026-12-24']) {
    const r = await get(url);
    assert.equal(r.statusCode, 403, `${url} is closed to a stranger`);
    assert.ok(!/figures|visitors/.test(r.body));
    assert.notEqual((await get(url, { 'x-ai-unlock': 'made-up-token' })).statusCode, 200, 'and to a made-up token');
  }
  const token = (await app.inject({ method: 'POST', url: '/api/ai/unlock', payload: { password: PW } })).json().token as string;
  const admin = { 'x-ai-unlock': token };
  assert.notEqual((await get('/api/admin/days', { cookie: `tm_admin=${encodeURIComponent(token)}` })).statusCode, 200, 'the cookie alone is not enough');
  const ok = await get('/api/admin/days', admin);
  assert.equal(ok.statusCode, 200, ok.body.slice(0, 200));
  assert.equal(ok.headers['cache-control'], 'no-store');
  const body = ok.json();
  assert.equal(body.days.length, 30);
  assert.equal(body.days[0].figures.views, null);
  assert.equal(body.days[28].figures.views !== null, true);
  assert.equal(body.days[28].figures.signups, null, 'no database: accounts are not recorded, not zero');
  assert.deepEqual(body.metrics.map((m: { key: string }) => m.key), METRICS.map((m) => m.key));
  const yesterday = addDays(riyadhDate(Date.now()), -1);
  assert.equal((await get(`/api/admin/day?day=${yesterday}`, admin)).json().day, yesterday);
  for (const bad of ['/api/admin/days?from=x', '/api/admin/days?from=2020-01-01', '/api/admin/day', '/api/admin/day?day=2999-01-01', '/api/admin/day?day=1%27'])
    assert.equal((await get(bad, admin)).statusCode, 400, bad);
  await app.close();
  console.log('days.test: the endpoints');
}

// -------------------------------------------------------- 6. the page ---
{
  new vm.Script(ADMIN_JS); // throws if the pieces do not make one script
  const names = [...ADMIN_JS.matchAll(/^(?:async )?function (\w+)\(/gm)].map((m) => m[1]!);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], 'no function is written twice: the later one would win in silence');
  const vars = [...ADMIN_JS.matchAll(/^var (\w+)/gm)].map((m) => m[1]!);
  assert.deepEqual(vars.filter((n, i) => vars.indexOf(n) !== i || names.includes(n)), [], 'nor a name');
  const groups = [...ADMIN_JS.slice(ADMIN_JS.indexOf('var GROUPS')).split('];')[0]!.matchAll(/\['(\w+)',/g)].map((m) => m[1]);
  for (const m of METRICS) assert.ok(groups.includes(m.group), `${m.key} has a place in the day view`);
  assert.equal(new Set(METRICS.map((m) => m.key)).size, METRICS.length);
  for (const m of METRICS) assert.ok(m.how.length > 20 && m.label, `${m.key} says how it is counted`);
  const locked = adminHtml(false);
  assert.ok(!locked.includes('/admin.js') && !locked.includes('/api/admin/'), 'a stranger is not given the dashboard or its addresses');
  assert.ok(!/<script(?![^>]*\ssrc=)/.test(adminHtml(true)) && !/\son\w+=/.test(adminHtml(true)), 'no inline script: the CSP would stop it');
  console.log('days.test: the page');
}

// ------------------------------------------------------ 7. Postgres ---
const url = process.env.DATABASE_URL;
if (!url) {
  console.log('days.test: Postgres skipped (no DATABASE_URL)');
} else {
  const pg = (await import('pg')).default;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  // A schema of its own: other suites' rows are not counted here.
  const schema = `days_${randomUUID().slice(0, 8)}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({ connectionString: url, max: 4, options: `-c search_path=${schema}` });
  try {
    const q = async (sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> => (await pool.query(sql, params)).rows;
    // As the live table stood before this release: no bot_name, no bots.
    await q(`CREATE TABLE visits (id BIGSERIAL PRIMARY KEY, visitor_key TEXT, source TEXT NOT NULL, referrer_host TEXT, utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
             path TEXT NOT NULL, device TEXT, os TEXT, browser TEXT, lang TEXT, country TEXT, is_bot BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await q('CREATE TABLE visits_daily (day DATE PRIMARY KEY, visitors INTEGER NOT NULL)');
    await q("INSERT INTO visits_daily VALUES ('2026-11-10', 41)");
    await q("INSERT INTO visits (source, path, is_bot, created_at) VALUES ('direct', '/', false, '2026-11-10 12:00Z'), ('direct', '/', true, '2026-11-10 12:00Z')");

    // Before the columns exist, writing and reading go on without them.
    const old = new PgTrafficRepository(pool);
    await old.recordMany([visit('2026-11-11T12:00:00Z', 'k1'), visit('2026-11-11T12:01:00Z', 'b1', { isBot: true, botName: 'Google' })]);
    const then = await old.perDay('2026-11-10', '2026-11-11');
    assert.deepEqual(then[0], { day: '2026-11-10', views: 1, bots: 1, visitors: 41, botVisitors: null }, 'the kept count of visitors; different bots were not kept then');
    assert.equal((await old.oneDay('2026-11-11')).botNames[0]!.key, '', 'a bot with no name kept');

    // The new columns are added and nothing already there changes.
    const before = JSON.stringify(await q('SELECT id, visitor_key, path, is_bot, created_at FROM visits ORDER BY id'));
    const repo = new PgTrafficRepository(pool);
    await repo.init();
    assert.equal(JSON.stringify(await q('SELECT id, visitor_key, path, is_bot, created_at FROM visits ORDER BY id')), before, 'the rows are as they were');
    assert.deepEqual(await q("SELECT to_char(day,'YYYY-MM-DD') AS day, visitors, bots FROM visits_daily"), [{ day: '2026-11-10', visitors: 41, bots: null }]);

    // Yesterday: 5 people and 2 bots. The nightly clean-up keeps both counts, and two days later the keys go.
    const yday = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10);
    const noon = `${yday}T12:00:00.000Z`;
    await repo.recordMany([...[1, 2, 3, 4, 5].flatMap((n) => [visit(noon, `h${n}`), visit(noon, `h${n}`)]), ...[1, 2, 2].map((n) => visit(noon, `b${n}`, { isBot: true, botName: 'Bing' }))]);
    const live = (await repo.perDay(yday, yday))[0]!;
    assert.deepEqual(live, { day: yday, views: 10, bots: 3, visitors: 5, botVisitors: 2 });
    await repo.purge();
    await q('UPDATE visits SET created_at = created_at - interval \'60 days\' WHERE created_at >= $1', [`${yday}T00:00:00Z`]);
    await q('UPDATE visits_daily SET day = day - 60 WHERE day = $1', [yday]);
    await repo.purge();
    const was = addDays(yday, -60);
    assert.equal(Number((await q('SELECT count(*) AS n FROM visits WHERE visitor_key IS NOT NULL'))[0]!.n), 0, 'the keys are gone');
    assert.deepEqual((await repo.perDay(was, was))[0], { ...live, day: was }, 'and the day still says 5 people and 2 bots');
    assert.deepEqual((await repo.oneDay(was)).botNames, [{ key: 'Bing', visits: 3 }]);

    // Everything else: real tables, one source missing altogether.
    await q('CREATE TABLE users (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), username TEXT, email TEXT, email_verified_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL)');
    await q('CREATE TABLE oauth_identities (user_id UUID, linked_at TIMESTAMPTZ)');
    await q('CREATE TABLE designs (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title TEXT, owner_id UUID, is_public BOOLEAN, is_template BOOLEAN DEFAULT false, remixed_from UUID, view_count INT DEFAULT 0, deleted_at TIMESTAMPTZ, created_at TIMESTAMPTZ)');
    await q('CREATE TABLE pro_orders (id UUID DEFAULT gen_random_uuid(), user_id UUID, amount INT, refunded INT DEFAULT 0, product TEXT, status TEXT, test_mode BOOLEAN, paid_at TIMESTAMPTZ, refunded_at TIMESTAMPTZ)');
    await q('CREATE TABLE events (id BIGSERIAL PRIMARY KEY, session_id TEXT, name TEXT, created_at TIMESTAMPTZ)');
    const u = await q(`INSERT INTO users (username, email, email_verified_at, created_at) VALUES
      ('early', 'early-secret@example.test', now(), '2026-11-14 20:59:59Z'), ('one', 'one-secret@example.test', now(), '2026-11-14 21:00:00Z'), ('two', 'two-secret@example.test', NULL, '2026-11-15 20:59:59Z') RETURNING id`);
    await q("INSERT INTO oauth_identities VALUES ($1, '2026-11-14 21:00:05Z')", [u[1]!.id]);
    await q("INSERT INTO designs (title, owner_id, is_public, is_template, created_at) VALUES ('Falcon', $1, true, false, '2026-11-15 10:00Z'), ('Hidden draft', $1, false, false, '2026-11-15 10:00Z'), ('A template', $1, true, true, '2026-11-15 10:00Z')", [u[1]!.id]);
    await q(`INSERT INTO pro_orders (user_id, amount, refunded, product, status, test_mode, paid_at, refunded_at) VALUES
      ($1, 1999, 0, 'monthly', 'paid', false, '2026-11-15 10:00Z', NULL), ($1, 999, 999, 'match', 'refunded', false, '2026-11-15 11:00Z', '2026-11-17 11:00Z'),
      ($1, 8999, 0, 'year', 'paid', true, '2026-11-15 11:00Z', NULL), ($1, 8999, 0, 'year', 'pending', false, NULL, NULL)`, [u[1]!.id]);
    await q("INSERT INTO events (session_id, name, created_at) VALUES ('s1','landed','2026-11-15 10:00Z'), ('s1','landed','2026-11-15 10:05Z'), ('s2','landed','2026-11-15 10:00Z'), ('s1','paint_first','2026-11-15 10:01Z')");

    const stats = new DayStats(repo, new PgDayStore(pool));
    const r = await stats.days('2026-11-13', '2026-11-17');
    assert.deepEqual(r.unreadable, [], 'a table that does not exist yet has nothing in it, and is no error');
    const f = (d: string) => r.days.find((x) => x.day === d)!.figures;
    assert.equal(f('2026-11-13').signups, null, 'the day before the first account');
    assert.equal(f('2026-11-14').signups, 1);
    assert.equal(f('2026-11-15').signups, 2, 'midnight to midnight in Riyadh, both ends');
    assert.equal(f('2026-11-15').verified, 1);
    assert.equal(f('2026-11-15').google, 1);
    assert.equal(f('2026-11-15').designs, 2, 'the starter templates are not designs somebody saved');
    assert.equal(f('2026-11-15').published, 1);
    assert.equal(f('2026-11-15').orders, 2, 'test and unpaid orders are left out');
    assert.equal(f('2026-11-15').income, 29.98);
    assert.equal(f('2026-11-15').refunds, 0);
    assert.equal(f('2026-11-17').refunds, 9.99, 'a refund is on the day it was sent back');
    assert.equal(f('2026-11-15').editor, 2, 'sessions, not presses');
    assert.equal(f('2026-11-15').aiRequests, null);
    assert.equal(f('2026-11-16').signups, 0);

    const day = await stats.day('2026-11-15');
    assert.deepEqual(day.signupsByHour, [{ hour: 0, count: 1 }, { hour: 23, count: 1 }]);
    assert.deepEqual(day.plans, [{ key: 'match', count: 1, amount: 9.99 }, { key: 'monthly', count: 1, amount: 19.99 }]);
    assert.deepEqual(day.designs.map((d) => [d.title, d.owner]), [['Falcon', 'one']], 'public designs only');
    const said = JSON.stringify([r, day]);
    assert.doesNotMatch(said, /secret@|Hidden draft|visitor_?key|"[hk]1"|@example/i, 'no address, no private title, no visitor key');
    console.log('days.test: Postgres');
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}
console.log('days.test: all passed');
