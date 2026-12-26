/**
 * The outage monitor (server/src/outage.ts): when it says something is down,
 * who it tells and how often, and that the pools stop waiting for a database
 * that is not there.
 *
 *   npx tsx server/test/outage.test.mts            (memory)
 *   DATABASE_URL=postgres://... npx tsx ...        (adds the real-database part)
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import { createPool, databaseProbe, DatabaseDownError, gatePool, isDatabaseUnavailable } from '../src/db';
import { isProviderFault, type EmailMessage } from '../src/email';
import { MoyasarClient } from '../src/moyasar';
import { howLong, OutageMonitor, pushTarget, timeWindow, type OutageOptions } from '../src/outage';
import { buildApp } from '../src/routes';
import { MemoryAuthRepository, MemoryDesignRepository } from '../src/memoryRepo';
import { shippedTemplateInfo } from '../src/templates';

const MIN = 60_000;
const T0 = Date.parse('2026-12-24T14:18:00Z'); // Thu 5:18 PM in Riyadh
const TOPIC = 'test-topic-0123456789';

interface Push { topic: string; title: string; message: string; priority: number; click: string }

function rig(over: Partial<OutageOptions> = {}) {
  const r = {
    t: T0, dbUp: true, pushOk: true, mailOk: true,
    pushes: [] as Push[], mails: [] as EmailMessage[], logs: [] as string[],
    monitor: null as unknown as OutageMonitor,
    /** Moves the clock on by `ms`, looking every 15 s as the server does. */
    async run(ms: number) {
      for (const end = r.t + ms; r.t < end;) {
        r.t += 15_000;
        await r.monitor.tick();
        await r.monitor.settled();
      }
    },
  };
  r.monitor = new OutageMonitor({
    probe: async () => { if (!r.dbUp) throw new Error('down'); },
    sender: { send: async (m) => { if (!r.mailOk) throw new Error('mail down'); r.mails.push(m); } },
    alertTo: 'owner@example.com',
    pushUrl: `https://ntfy.sh/${TOPIC}`,
    now: () => r.t,
    everyMs: 0,
    log: (m) => r.logs.push(m),
    fetch: (async (url: string, init: { body: string }) => {
      assert.equal(url, 'https://ntfy.sh/', 'the topic is not in the address');
      if (!r.pushOk) throw new Error('no network');
      r.pushes.push(JSON.parse(init.body));
      return new Response('{}');
    }) as unknown as typeof fetch,
    ...over,
  });
  return r;
}

// --- the database, from the first miss to the all-clear ---
{
  const r = rig();
  await r.run(5 * MIN);
  assert.deepEqual(r.monitor.status(), { ok: true, down: [], since: null, alerted: false, planned: null, note: null });

  r.dbUp = false;
  await r.run(30_000);
  assert.equal(r.monitor.databaseDown(), false, 'two misses are a blip');
  await r.run(15_000);
  assert.equal(r.monitor.databaseDown(), true, 'three are not');
  assert.equal(r.monitor.status().since, new Date(T0 + 5 * MIN + 15_000).toISOString(), 'counted from the first miss');
  assert.equal(r.pushes.length, 0, 'the phone waits two minutes');
  await r.run(90_000);
  assert.equal(r.pushes.length, 1);
  assert.equal(r.mails.length, 1);
  assert.equal(r.pushes[0]!.topic, TOPIC);
  assert.equal(r.pushes[0]!.priority, 5);
  assert.match(r.pushes[0]!.message, /Down since Thu 5:23 PM, Saudi time/);
  assert.equal(r.mails[0]!.to, 'owner@example.com');
  assert.equal(r.monitor.status().alerted, true);

  await r.run(28 * MIN);
  assert.equal(r.pushes.length, 1, 'then quiet for half an hour');
  await r.run(3 * MIN);
  assert.equal(r.pushes.length, 2, 'and a reminder');
  assert.match(r.pushes[1]!.title, /Still down after 32 min/);
  await r.run(60 * MIN);
  assert.equal(r.pushes.length, 4, 'one each half hour');

  r.dbUp = true;
  await r.run(15_000);
  assert.equal(r.monitor.databaseDown(), true, 'one answer is not back yet');
  await r.run(15_000);
  assert.equal(r.monitor.databaseDown(), false, 'two are');
  assert.match(r.pushes.at(-1)!.title, /database is back/);
  assert.match(r.pushes.at(-1)!.message, /from Thu 5:23 PM to Thu/);
  const n = r.pushes.length;
  await r.run(60 * MIN);
  assert.equal(r.pushes.length, n, 'and nothing after');
  assert.ok(!r.logs.join('\n').includes(TOPIC), 'the topic never reaches the log');
  console.log('  a long outage: passed');
}

// --- every admin sign-in, at once, on both channels ---
{
  const r = rig();
  assert.equal(await r.monitor.adminSignIn(), true);
  assert.equal(await r.monitor.adminSignIn(), true);
  assert.equal(r.pushes.length, 2, 'each one, with nothing held back');
  assert.equal(r.mails.length, 2);
  assert.equal(r.pushes[0]!.title, 'Tifo Maker: admin sign-in');
  assert.match(r.pushes[0]!.message, /admin password on Thu 5:18 PM, Saudi time/);
  assert.match(r.pushes[0]!.message, /AI_ADMIN_PASSWORD/, 'and what to do if it was not the owner');
  assert.equal(r.pushes[0]!.click, 'https://tifomaker.org/admin#security');
  assert.equal(r.mails[0]!.to, 'owner@example.com');
  assert.match(r.mails[0]!.text ?? '', /tifomaker\.org\/admin#security/);
  await r.monitor.adminSignIn('@boss');
  assert.match(r.pushes[2]!.message, /The account @boss opened the admin tools/);
  assert.doesNotMatch(r.pushes[2]!.message, /AI_ADMIN_PASSWORD/);

  r.pushOk = false;
  assert.equal(await r.monitor.adminSignIn(), true, 'the phone cannot be reached: the email still goes');
  assert.equal(r.mails.length, 4);
  r.mailOk = false;
  assert.equal(await r.monitor.adminSignIn(), false, 'neither works: it says so and does not throw');
  assert.match(r.logs.at(-1)!, /admin sign-in alert did not go out/);
  assert.ok(!r.logs.join('\n').includes(TOPIC));
  assert.equal(r.monitor.status().ok, true, 'and it is not an outage');

  const none = rig({ pushUrl: undefined, alertTo: undefined });
  assert.equal(await none.monitor.adminSignIn(), false);
  assert.equal(none.logs.length, 0, 'nowhere to send it: quiet');
  console.log('  admin sign-ins: passed');
}

// --- a blip nobody needs to hear about, and flapping ---
{
  const r = rig();
  r.dbUp = false; await r.run(75_000);
  assert.equal(r.monitor.databaseDown(), true);
  r.dbUp = true; await r.run(5 * MIN);
  assert.equal(r.monitor.databaseDown(), false);
  assert.equal(r.pushes.length + r.mails.length, 0, 'under two minutes: logged, not sent');
  for (let i = 0; i < 8; i++) { r.dbUp = i % 2 === 0; await r.run(15_000); }
  assert.equal(r.monitor.databaseDown(), false, 'every other answer missing is not three in a row');
  console.log('  blips: passed');
}

// --- one channel failing, then both ---
{
  const r = rig();
  r.dbUp = false; r.pushOk = false;
  await r.run(3 * MIN);
  assert.equal(r.mails.length, 1, 'the email still goes');
  assert.equal(r.monitor.status().alerted, true);

  const q = rig();
  q.dbUp = false; q.pushOk = false; q.mailOk = false;
  await q.run(5 * MIN);
  assert.equal(q.monitor.status().alerted, false, 'nobody told: the outside check can see it');
  assert.ok(!q.logs.join('\n').includes(TOPIC));
  q.pushOk = true;
  await q.run(MIN);
  assert.equal(q.pushes.length, 1, 'tried again within a minute');
  assert.equal(q.monitor.status().alerted, true);

  const none = rig({ pushUrl: undefined, alertTo: undefined });
  none.dbUp = false;
  await none.run(5 * MIN);
  assert.equal(none.monitor.databaseDown(), true, 'no channel set: it still knows');
  console.log('  channels: passed');
}

// --- a slow probe is not run twice, and a slow alert holds nothing up ---
{
  let calls = 0;
  let finish = (): void => {};
  const r = rig({ probe: () => { calls++; return new Promise<void>((ok) => { finish = ok; }); } });
  const first = r.monitor.tick();
  await r.monitor.tick();
  assert.equal(calls, 1);
  finish();
  await first;
  console.log('  overlap: passed');
}

// --- email and payments, from how the real calls went ---
{
  const r = rig();
  r.monitor.report('email', false); r.monitor.report('email', false);
  await r.run(5 * MIN);
  assert.equal(r.monitor.status().ok, true, 'two failed emails are not an outage');
  r.monitor.report('email', false);
  assert.deepEqual(r.monitor.status().down, ['email']);
  assert.equal(r.monitor.databaseDown(), false);
  await r.run(15_000);
  assert.match(r.pushes.at(-1)!.title, /emails are not going out/);
  r.monitor.report('email', true);
  await r.run(15_000);
  assert.match(r.pushes.at(-1)!.title, /email is back/);

  r.monitor.report('payments', false); r.monitor.report('payments', false);
  assert.deepEqual(r.monitor.status().down, ['payments']);
  await r.run(29 * MIN);
  assert.deepEqual(r.monitor.status().down, ['payments']);
  await r.run(2 * MIN);
  assert.equal(r.monitor.status().ok, true, 'nobody tried for half an hour: no notice is kept up on a guess');
  assert.match(r.pushes.at(-1)!.title, /no new payments failures/);

  assert.equal(isProviderFault(new Error('resend send failed: 422 bad address')), false);
  for (const m of ['resend send failed: 401 x', 'resend send failed: 403 x', 'resend send failed: 429 x', 'resend send failed: 500 x', 'fetch failed']) assert.equal(isProviderFault(new Error(m)), true, m);

  const seen: boolean[] = [];
  const answers: (() => Promise<Response>)[] = [
    async () => new Response('{}', { status: 503 }),
    async () => { throw new TypeError('fetch failed'); },
    async () => new Response('{}', { status: 401 }),
    async () => new Response('{}', { status: 404 }),
    async () => new Response('{}', { status: 422 }),
  ];
  const c = new MoyasarClient('sk_test_xxxxxxxx', { fetch: (() => answers.shift()!()) as unknown as typeof fetch, onResult: (ok) => seen.push(ok) });
  for (let i = 0; i < 5; i++) await c.payment('760878ec-d1d3-5f72-9056-191683f55872').catch(() => {});
  assert.deepEqual(seen, [false, false, false, true, true], 'a refusal is an answer; silence, a 5xx or a refused key is not');
  console.log('  email and payments: passed');
}

// --- planned work and the note after an outage: each comes and goes by itself ---
{
  const at = Date.parse;
  const w = '2027-01-10T22:00+03:00/2027-01-10T22:30+03:00';
  const day = 24 * 60 * MIN;
  const start = at('2027-01-10T19:00Z');
  assert.equal(timeWindow(w, start - day - 1, day), null, 'not before the day before');
  assert.deepEqual(timeWindow(w, start - day, day), { from: '2027-01-10T19:00:00.000Z', until: '2027-01-10T19:30:00.000Z' });
  assert.ok(timeWindow(w, start + 29 * MIN, day));
  assert.equal(timeWindow(w, start + 30 * MIN, day), null, 'over: gone');
  const n = '2026-12-24T17:18+03:00/2026-12-25T09:15+03:00/2026-12-28T00:00+03:00';
  assert.ok(timeWindow(n, at('2026-12-27T20:59Z')));
  assert.equal(timeWindow(n, at('2026-12-27T21:00Z')), null);
  for (const bad of [undefined, '', 'tonight', '2027-01-10', `${w.split('/')[1]}/${w.split('/')[0]}`, 'x/y/z']) assert.equal(timeWindow(bad, start, day), null, String(bad));
}

// --- small things ---
assert.equal(howLong(20_000), 'less than a minute');
assert.equal(howLong(60 * MIN), '1 h');
assert.equal(howLong((15 * 60 + 57) * MIN), '15 h 57 min');
assert.equal(pushTarget('https://ntfy.sh/short'), null, 'a topic short enough to guess is refused');
assert.equal(pushTarget(`http://ntfy.sh/${TOPIC}`), null);
assert.equal(pushTarget(`https://ntfy.sh/${TOPIC}/json`), null);
assert.equal(pushTarget(undefined), null);
for (const e of [new DatabaseDownError(), { code: 'ECONNREFUSED', syscall: 'connect' }, { code: '58030' }]) assert.ok(isDatabaseUnavailable(e));
assert.ok(!isDatabaseUnavailable({ code: 'ECONNREFUSED' }), 'another service refusing a call is not the database');

// --- the routes ---
{
  const r = rig();
  const auth = new MemoryAuthRepository();
  const designs = new MemoryDesignRepository((id) => auth.usernameOf(id));
  const app = await buildApp(designs, auth, shippedTemplateInfo(), { outage: r.monitor });
  const good = await app.inject('/api/status');
  assert.deepEqual(good.json(), { ok: true, down: [], since: null, alerted: false, planned: null, note: null });
  assert.equal(good.headers['cache-control'], 'no-store');

  (designs as unknown as { listPublicPage: unknown }).listPublicPage = async () => { throw new DatabaseDownError(); };
  const busy = await app.inject('/api/gallery');
  assert.equal(busy.statusCode, 503);
  assert.equal(busy.headers['x-outage'], undefined, 'a failure on its own is not an outage');

  r.dbUp = false; await r.run(MIN);
  const down = await app.inject('/api/gallery');
  assert.equal(down.statusCode, 503);
  assert.equal(down.headers['x-outage'], 'database');
  assert.equal(down.json().code, 'retry', 'the code older pages know');
  (designs as unknown as { get: unknown }).get = async () => { throw new DatabaseDownError(); };
  assert.equal((await app.inject('/api/designs/760878ec-d1d3-4f72-9056-191683f55872')).statusCode, 503, 'a tifo that cannot be read is not "not found"');
  (designs as unknown as { get: unknown }).get = async () => { throw Object.assign(new Error('x'), { code: '22P02' }); };
  assert.equal((await app.inject('/api/designs/760878ec-d1d3-4f72-9056-191683f55872')).statusCode, 404);
  const status = await app.inject('/api/status');
  assert.equal(status.statusCode, 200);
  assert.deepEqual(status.json().down, ['database']);
  assert.equal(status.headers['x-outage'], undefined);
  assert.deepEqual((await app.inject('/health')).json(), { ok: true }, 'Railway must not restart it for this');
  await app.close();
  console.log('  routes: passed');
}

// --- a real database that goes away ---
if (process.env.DATABASE_URL) {
  const target = new URL(process.env.DATABASE_URL);
  let mode: 'up' | 'hang' | 'refuse' = 'up';
  const socks = new Set<net.Socket>();
  const proxy = net.createServer((a) => {
    socks.add(a);
    a.on('error', () => {}).on('close', () => socks.delete(a));
    if (mode === 'refuse') return void a.destroy();
    if (mode === 'hang') return; // accepts and says nothing, as on 24 December
    const b = net.connect(Number(target.port || 5432), target.hostname);
    socks.add(b);
    b.on('error', () => a.destroy()).on('close', () => { socks.delete(b); a.destroy(); });
    a.on('close', () => b.destroy());
    a.on('data', (d) => { if (mode === 'up') b.write(d); });
    b.on('data', (d) => { if (mode === 'up') a.write(d); });
  });
  await new Promise<void>((ok) => proxy.listen(0, '127.0.0.1', ok));
  const via = new URL(target);
  via.hostname = '127.0.0.1';
  via.port = String((proxy.address() as net.AddressInfo).port);

  const pool = createPool(via.href, 'app');
  let down = false;
  const gate = gatePool(pool, () => down);
  const probe = databaseProbe(via.href, pool, 300);
  const timed = async (f: () => Promise<unknown>): Promise<[unknown, number]> => {
    const t = performance.now();
    const e = await f().then(() => null, (x) => x ?? new Error('rejected'));
    return [e, performance.now() - t];
  };

  await pool.query('SELECT 1');
  assert.equal((await timed(probe))[0], null, 'up');
  assert.equal((await timed(probe))[0], null, 'and again on the kept connection');

  // Frozen mid-request: the socket stays open and nothing ever comes back.
  const busy = await pool.connect();
  mode = 'hang';
  const stuck = timed(() => busy.query('SELECT 1'));
  await new Promise((ok) => setTimeout(ok, 100));
  gate.cut();
  const [e, t] = await stuck;
  assert.ok(isDatabaseUnavailable(e) && t < 1000, `a request already waiting is let go (${(e as Error)?.message}, ${Math.round(t)} ms)`);
  busy.release(true);

  for (const how of ['hang', 'refuse'] as const) {
    mode = how;
    if (how === 'refuse') for (const s of socks) s.destroy();
    const [err, ms] = await timed(probe);
    assert.ok(err, `${how}: missed`);
    assert.ok(ms < 1500, `${how}: within its time limits (${Math.round(ms)} ms)`);
    down = true;
    const [e1, t1] = await timed(() => pool.query('SELECT 1'));
    assert.ok(e1 instanceof DatabaseDownError && t1 < 50, `${how}: the pool answers at once (${Math.round(t1)} ms)`);
    const [e2] = await timed(() => pool.connect());
    assert.ok(e2 instanceof DatabaseDownError, `${how}: a transaction too`);
    mode = 'up';
    for (const s of socks) s.destroy();
    await new Promise((ok) => setTimeout(ok, 50));
    // The first look may spend itself on a connection that died; the monitor asks twice anyway.
    await timed(probe);
    assert.equal((await timed(probe))[0], null, `${how}: seen to be back while the pool is still closed`);
    down = false;
    assert.equal((await pool.query('SELECT 1 AS one')).rows[0].one, 1, `${how}: and the pool works again`);
  }

  // Every request connection taken: busy, not down.
  const held = await Promise.all(Array.from({ length: 20 }, () => pool.connect()));
  assert.equal((await timed(probe))[0], null, 'a full pool is not a dead database');
  held.forEach((c) => c.release());
  for (const s of socks) s.destroy();
  await pool.end();
  proxy.close();
  console.log('  a real database going away: passed');
} else {
  console.log('  a real database going away: skipped (set DATABASE_URL to run)');
}

console.log('outage: all assertions passed');
process.exit(0);
