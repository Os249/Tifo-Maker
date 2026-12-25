/** The outside check and its page (cloudflare/outage-worker.mjs), with the network and the clock stood in for. */
import assert from 'node:assert/strict';

const file: string = new URL('../../cloudflare/outage-worker.mjs', import.meta.url).href;
const { default: worker, check } = await import(file);

const MIN = 60_000;
const T0 = Date.parse('2026-12-24T14:18:00Z');
let site: (path: string) => Response | Promise<Response>;
const ok = (): Response => new Response('{"ok":true}');
const pushes: { title: string; message: string; topic: string; priority: number }[] = [];
let pushOk = true;
globalThis.fetch = (async (input: string | Request, init?: { body?: string }) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (url.host === 'ntfy.sh') {
    assert.equal(url.pathname, '/', 'the topic is not in the address');
    if (!pushOk) return new Response('', { status: 500 });
    pushes.push(JSON.parse(init!.body!));
    return ok();
  }
  return site(url.pathname);
}) as unknown as typeof fetch;

const kv = new Map<string, string>();
let writes = 0;
const env = {
  PUSH_URL: 'https://ntfy.sh/test-topic-0123456789',
  STATE: {
    get: async (k: string) => JSON.parse(kv.get(k) ?? 'null'),
    put: async (k: string, v: string) => { writes++; kv.set(k, v); },
    delete: async (k: string) => { writes++; kv.delete(k); },
  },
};
let t = T0;
const run = async (minutes: number): Promise<void> => { for (let i = 0; i < minutes; i++) { t += MIN; await check(env, t).catch(() => {}); } };

// All well: a day of looks writes nothing.
site = ok;
await run(60);
assert.equal(writes + pushes.length, 0);

// The site gone: told once it has lasted, reminded, and told when it is back.
site = () => new Response('<h1>522</h1>', { status: 522 });
await run(2);
assert.equal(pushes.length, 0, 'a minute is a deploy, not an outage');
await run(1);
assert.equal(pushes.length, 1);
assert.equal(pushes[0]!.title, 'Tifo Maker is down');
assert.equal(pushes[0]!.topic, 'test-topic-0123456789');
await run(29);
assert.equal(pushes.length, 1);
await run(1);
assert.match(pushes[1]!.title, /Still down after 32 min/);
assert.ok(writes <= 4, `the free plan's writes are not spent on waiting (${writes})`);
site = ok;
await run(1);
assert.match(pushes[2]!.title, /is back/);
await run(5);
assert.equal(pushes.length, 3);
assert.equal(kv.size, 0);

// A blip is nobody's business, and a push that failed is tried again.
site = () => { throw new Error('no route'); };
await run(1); site = ok; await run(3);
assert.equal(pushes.length, 3);
site = () => { throw new Error('no route'); };
pushOk = false; await run(6);
pushOk = true; await run(1);
assert.equal(pushes.length, 4);
site = ok; await run(1);
pushes.length = 0;

// The database: the server's to tell, unless it could not.
const status = (alerted: boolean) => (p: string): Response => (p === '/health' ? ok() : new Response(JSON.stringify({ ok: false, down: ['database'], since: new Date(T0).toISOString(), alerted })));
t = T0; site = status(true); await run(30);
assert.equal(pushes.length, 0);
t = T0; site = status(false); await run(4);
assert.equal(pushes.length, 0);
await run(1);
assert.equal(pushes.length, 1);
assert.match(pushes[0]!.title, /database not working/);
console.log('  the outside check: passed');

// ---- the page ----
const ask = (path: string, headers: Record<string, string> = { accept: 'text/html' }, method = 'GET'): Promise<Response> =>
  worker.fetch(new Request(`https://tifomaker.org${path}`, { headers, method }), env, { passThroughOnException() {} });
site = () => new Response('the site', { headers: { 'x-a': '1' } });
const through = await ask('/');
assert.equal(await through.text(), 'the site');
assert.equal(through.headers.get('x-a'), '1');
for (const own of [404, 403, 500, 503]) {
  site = () => new Response('own', { status: own });
  assert.equal(await (await ask('/')).text(), 'own', `${own} is the server's own answer`);
}
for (const [name, gone] of [
  ['502', () => new Response('', { status: 502 })],
  ['522', () => new Response('', { status: 522 })],
  ['530', () => new Response('', { status: 530 })],
  ['a stopped service', () => new Response('', { status: 404, headers: { 'x-railway-fallback': 'true' } })],
  ['no answer', () => { throw new Error('reset'); }],
] as [string, () => Response][]) {
  site = gone;
  const r = await ask('/community');
  assert.equal(r.status, 503, name);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const html = await r.text();
  assert.match(html, /<html lang="en"[\s\S]*Tifo Maker is down right now\.[\s\S]*تيفو ميكر متوقف الحين\./, name);
  assert.match(html, /http-equiv="refresh" content="30"/);
}
site = () => new Response('', { status: 522 });
for (const r of [await ask('/ar/community'), await ask('/', { accept: 'text/html', 'accept-language': 'ar-SA,ar;q=0.9' })]) {
  assert.match(await r.text(), /<html lang="ar" dir="rtl"[\s\S]*<h1>تيفو ميكر متوقف الحين\./);
}
assert.equal((await ask('/api/me', { accept: 'application/json' })).status, 522, 'the pages\' own requests are left alone');
assert.equal((await ask('/x', { accept: 'text/html' }, 'POST')).status, 522);
console.log('  the page: passed');
console.log('outage worker: all assertions passed');
