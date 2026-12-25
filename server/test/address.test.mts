/**
 * Who a request came from, on the live site's real path:
 *
 *   visitor -> Cloudflare -> Railway's network -> this server
 *
 * Every per-address limit and every visitor count goes by req.ip. In December
 * 2026 Railway turned out to put an address of its own network last in
 * X-Forwarded-For, so everybody arriving by one of its machines was one
 * client. The fix believes CF-Connecting-IP, but only next to the right
 * ORIGIN_SECRET. What has to hold: two visitors are two; one visitor is one
 * whatever they write in a header; nobody without the secret chooses an
 * address; and nothing changes for a server without Cloudflare.
 *
 *   npx tsx server/test/address.test.mts
 *
 * All addresses are from the ranges set aside for documentation and tests.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { MemoryAuthRepository, MemoryDesignRepository } from '../src/memoryRepo';
import { cloudflareClient } from '../src/proxyTrust';
import { buildApp } from '../src/routes';
import { MemoryTrafficRepository, type TimedVisit } from '../src/trafficRepo';

const SECRET = randomBytes(32).toString('hex');
const PLATFORM = '100.64.0.7'; // the socket: Railway's inner proxy
const EDGE = '198.18.7.7'; // Railway's own network, the last X-Forwarded-For entry
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

class Recorder extends MemoryTrafficRepository {
  seen: TimedVisit[] = [];
  override async recordMany(rows: TimedVisit[]): Promise<void> {
    this.seen.push(...rows);
    await super.recordMany(rows);
  }
}

type Headers = Record<string, string | string[]>;

const savedMode = process.env.TRUST_PROXY;
const build = async (mode: string | undefined, originSecret: string | undefined, extra: Record<string, unknown> = {}): Promise<FastifyInstance> => {
  if (mode === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = mode;
  const auth = new MemoryAuthRepository();
  const app = await buildApp(new MemoryDesignRepository((id) => auth.usernameOf(id)), auth, { list: async () => [] } as never, { rateLimit: true, ...(originSecret ? { originSecret } : {}), ...extra });
  app.get('/__who', async (req) => ({ ip: req.ip, secret: 'x-origin-secret' in req.headers }));
  app.get('/__page', async (_req, reply) => reply.type('text/html').send('<!doctype html><title>x</title>'));
  return app;
};
/** What reaches the server for a visitor who came the normal way. */
const through = (visitor: string, over: Headers = {}): Headers => ({
  'x-origin-secret': SECRET,
  'cf-connecting-ip': visitor,
  'cf-ipcountry': 'SA',
  'x-forwarded-for': `${visitor}, ${EDGE}`,
  'user-agent': UA,
  ...over,
});
const who = async (app: FastifyInstance, headers: Headers): Promise<{ status: number; ip?: string; secret?: boolean }> => {
  const r = await app.inject({ method: 'GET', url: '/__who', remoteAddress: PLATFORM, headers });
  return { status: r.statusCode, ...(r.statusCode === 200 ? (r.json() as { ip: string; secret: boolean }) : {}) };
};
const signIn = async (app: FastifyInstance, headers: Headers): Promise<number> =>
  (await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: PLATFORM, headers, payload: { username: 'nobody_here', password: 'not the password' } })).statusCode;

try {
  // ------------------------------------------------ 1. reading the header ---
  assert.equal(cloudflareClient('203.0.113.5'), '203.0.113.5');
  assert.equal(cloudflareClient(' 2001:db8::5 '), '2001:db8::5');
  for (const bad of [undefined, '', 'visitor', '203.0.113.5, 203.0.113.6', '203.0.113.5:443', '203.0.113.999', ['203.0.113.5', '203.0.113.6'], '<b>1</b>'])
    assert.equal(cloudflareClient(bad), undefined, `not exactly one address: ${JSON.stringify(bad)}`);
  console.log('address.test: the header');

  // --------------------------------------------- 2. the live site's shape ---
  {
    const lines: string[] = [];
    const traffic = new Recorder();
    const app = await build('cloudflare', SECRET, { traffic, logger: true, logStream: { write: (l: string) => { lines.push(l); } } });
    assert.deepEqual(await who(app, through('203.0.113.5')), { status: 200, ip: '203.0.113.5', secret: false }, 'the visitor, not the machine they came by, and no route sees the secret');
    assert.equal((await who(app, through('2001:db8:1:2::9'))).ip, '2001:db8:1:2::9');
    // Whatever the visitor wrote in the other headers, Cloudflare passes on and we ignore.
    for (const forged of [{ 'x-forwarded-for': `192.0.2.1, 203.0.113.5, ${EDGE}` }, { 'x-real-ip': '192.0.2.1' }, { 'true-client-ip': '192.0.2.1' }, { forwarded: 'for=192.0.2.1' }, { 'x-forwarded-for': '173.245.48.1, 173.245.48.2' }] as Headers[])
      assert.equal((await who(app, through('203.0.113.5', forged))).ip, '203.0.113.5', JSON.stringify(forged));
    // A header that is not one address is not believed: back to the hop rule, never to what it says.
    assert.equal((await who(app, through('203.0.113.5', { 'cf-connecting-ip': '192.0.2.1, 203.0.113.5' }))).ip, EDGE);

    // Pages: two people are two, one person twice is one, and the country is Cloudflare's.
    const page = (headers: Headers) => app.inject({ method: 'GET', url: '/__page', remoteAddress: PLATFORM, headers });
    for (const v of ['203.0.113.5', '203.0.113.6', '203.0.113.5']) assert.equal((await page(through(v))).statusCode, 200);
    // Refused at the door, so never a visitor.
    assert.equal((await page({ 'cf-connecting-ip': '203.0.113.8', 'cf-ipcountry': 'BR', 'user-agent': UA })).statusCode, 403);
    await new Promise((r) => setTimeout(r, 50));
    await app.close();
    assert.equal(traffic.seen.length, 3, `three page views (${traffic.seen.length})`);
    assert.equal(new Set(traffic.seen.map((s) => s.visit.visitorKey)).size, 2, 'by two visitors');
    assert.ok(traffic.seen.every((s) => s.visit.country === 'SA'), 'with their country');
    assert.ok(!JSON.stringify(traffic.seen).includes('203.0.113.'), 'and no address is kept');
    assert.ok(lines.some((l) => l.includes('"remoteAddress":"203.0.113.6"')), 'the request log names the same address the limits use');
    assert.ok(!lines.some((l) => l.includes(SECRET)), 'and never the secret');
    console.log('address.test: visitors told apart');
  }

  // --------------------------------------------- 3. the sign-in limit ---
  {
    const app = await build('cloudflare', SECRET);
    // Ten tries a minute each, not ten between everybody.
    for (let i = 0; i < 10; i++) assert.equal(await signIn(app, through('203.0.113.20')), 401, `try ${i + 1}`);
    assert.equal(await signIn(app, through('203.0.113.20')), 429, 'the eleventh');
    assert.equal(await signIn(app, through('203.0.113.21')), 401, 'somebody else, by the same machine, can still sign in');
    // The one who is out of tries cannot write their way out.
    for (let i = 0; i < 12; i++) {
      const fake = `192.0.2.${i + 1}`;
      for (const forged of [{ 'x-forwarded-for': `${fake}, ${EDGE}` }, { 'x-forwarded-for': `${fake}, 173.245.48.1` }, { 'x-real-ip': fake }, { 'true-client-ip': fake }, { 'cf-connecting-ipv6': '2001:db8::1' }] as Headers[])
        assert.equal(await signIn(app, through('203.0.113.20', forged)), 429, `still out: ${JSON.stringify(forged)}`);
    }
    // One home line has a whole /64 of IPv6 addresses. It is one client.
    for (let i = 0; i < 10; i++) assert.equal(await signIn(app, through(`2001:db8:5:5::${(i + 1).toString(16)}`)), 401);
    assert.equal(await signIn(app, through('2001:db8:5:5:ffff::1')), 429, 'the same line, another address');
    assert.equal(await signIn(app, through('2001:db8:5:6::1')), 401, 'the neighbour');
    // Around Cloudflare, with any address written anywhere: never reaches the sign-in at all.
    for (const headers of [
      { 'cf-connecting-ip': '192.0.2.50' },
      { 'cf-connecting-ip': '192.0.2.51', 'x-forwarded-for': '192.0.2.51, 173.245.48.1', 'cf-ray': 'x' },
      { 'cf-connecting-ip': '192.0.2.52', 'x-origin-secret': SECRET.slice(0, -1) + (SECRET.endsWith('0') ? '1' : '0') },
      { 'cf-connecting-ip': '192.0.2.53', 'x-origin-secret': '' },
    ] as Headers[]) assert.equal(await signIn(app, headers), 403, JSON.stringify(Object.keys(headers)));
    await app.close();
  }
  {
    // A flood around Cloudflare counts against the machine it came by, not a new name each time...
    const app = await build('cloudflare', SECRET);
    let last = 0;
    for (let i = 0; i < 301; i++) last = (await who(app, { 'cf-connecting-ip': `192.0.2.${i % 250}`, 'x-forwarded-for': `192.0.2.${i % 250}, 198.18.9.9` })).status;
    assert.equal(last, 429, 'refusals are counted too, whatever address they claim');
    // ...and the address it claimed is not the one that gets blocked.
    assert.equal((await who(app, through('192.0.2.1'))).status, 200, 'nobody can use up a stranger’s limit by naming them');
    await app.close();
  }
  console.log('address.test: the sign-in limit holds, and is each visitor’s own');

  // ----------------------------- 4. everywhere else, exactly as before ---
  {
    const noLock = await build('cloudflare', undefined);
    assert.equal((await who(noLock, { 'cf-connecting-ip': '192.0.2.9', 'x-origin-secret': SECRET, 'x-forwarded-for': `192.0.2.9, ${EDGE}` })).ip, EDGE, 'no secret set on the server: the header is never believed');
    assert.equal((await who(noLock, { 'cf-connecting-ip': '192.0.2.9', 'x-forwarded-for': '203.0.113.9, 173.245.48.1' })).ip, '203.0.113.9', 'and the hop rule still works');
    await noLock.close();
    for (const mode of ['1', '0', undefined]) {
      const app = await build(mode, SECRET);
      const r = await who(app, through('203.0.113.5'));
      assert.equal(r.status, 200);
      assert.notEqual(r.ip, '203.0.113.5', `TRUST_PROXY=${mode}: only cloudflare mode believes Cloudflare`);
      await app.close();
    }
  }
  console.log('address.test: unchanged without Cloudflare');
} finally {
  if (savedMode === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = savedMode;
}
console.log('address.test: all passed');
