/**
 * Dev-only: what a banner actually looks like in the product.
 *
 *   npm run shots:banner              → preview-out/banners/*.png
 *   npm run shots:banner <ground>     → just that ground
 *
 * `npm run sweep:banner` proves the geometry — every slot, every ground, both
 * kinds — and proves nothing about whether it LOOKS like a banner. This is the
 * other half: real frames from the real simulator, with the rig's own
 * penetration figure printed beside each one, because a screenshot cannot tell
 * you a sheet is two centimetres inside the concrete and a number cannot tell
 * you it reads as a folded screen.
 *
 * Shot from a LOW, grazing angle on purpose. From the camera gantry a banner
 * that has sunk into the seating looks identical to one lying on it; from
 * pitch level, looking along the terracing, it is unmistakable.
 */
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Page } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'preview-out/banners');
const filter = process.argv[2] ?? '';

interface Spec {
  name: string;
  ground: string;
  kind: 'stand' | 'hanging' | 'sign';
  stand: 0 | 1 | 2 | 3;
  /** A sign's row (-1 the fence), place in half blocks and length in metres. */
  row?: number;
  at?: number;
  lengthM?: number;
  from: number;
  span: number;
  tier: number;
  aspect?: number;
  wind?: number;
  progress?: number;
  elevationDeg?: number;
  tod?: 'day' | 'night';
  /** How many stands the run may stretch across. */
  stands?: number;
  /** A plain field with no artwork, for the see-through check. */
  plain?: boolean;
  label?: string;
  /**
   * Also write a second frame, most of a gust later.
   *
   * For eyeballing the wind, which no single still can show. The GEOMETRY
   * moving is proved by the sweep's MOVES check; what these two frames answer
   * is whether you can SEE it, which is a question about the material as much
   * as about the motion.
   */
  pair?: boolean;
  /** Look from the side and above (1 from one end, -1 from the other), to see what the sheet hangs from. */
  side?: 1 | -1;
  /** How many of its corners stand on poles: checked against the rig's own count. */
  poles?: number;
}

/**
 * The shots that would have caught the last four rounds of bugs.
 *
 * Not a gallery: each one is a case that broke before. The whole-stand run is
 * where a banner used to hang into the skyline; the corner run is where the
 * geometry used to fold; the tall aspect is where a size change used to break
 * it; the grazing angle is where a sunk banner used to hide.
 */
const SHOTS: Spec[] = [
  { name: 'kop-two-blocks', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, label: 'ALWAYS' },
  { name: 'kop-two-blocks-grazing', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, elevationDeg: 6, label: 'ALWAYS' },
  { name: 'whole-stand', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: 0, span: 8, tier: -1, label: 'ONE CLUB' },
  { name: 'corner-run', ground: 'generic-bowl-60k', kind: 'stand', stand: 1, from: 0, span: 3, tier: -1, label: 'NORD' },
  { name: 'upper-tier', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 3, tier: 1, label: 'ULTRAS' },
  { name: 'lower-tier', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 3, tier: 0, label: 'ULTRAS' },
  { name: 'tall-aspect', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 1, tier: -1, aspect: 2.4, label: 'S' },
  { name: 'wide-aspect', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 4, tier: -1, aspect: 0.18, label: 'FOREVER' },
  { name: 'hanging-whole', ground: 'generic-bowl-60k', kind: 'hanging', stand: 0, from: -1, span: 2, tier: -1, label: 'CURVA' },
  { name: 'hanging-lower', ground: 'generic-bowl-60k', kind: 'hanging', stand: 0, from: -1, span: 2, tier: 0, label: 'CURVA' },
  { name: 'hanging-fascia', ground: 'generic-bowl-60k', kind: 'hanging', stand: 0, from: -1, span: 4, tier: 1, label: 'CURVA NORD' },
  // Every stand, so "changing the stand does nothing" cannot come back
  // unnoticed: the four frames have to be four different parts of the ground.
  { name: 'stand-N', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, label: 'NORD' },
  { name: 'stand-E', ground: 'generic-bowl-60k', kind: 'stand', stand: 1, from: -1, span: 2, tier: -1, label: 'EST' },
  { name: 'stand-S', ground: 'generic-bowl-60k', kind: 'stand', stand: 2, from: -1, span: 2, tier: -1, label: 'SUD' },
  { name: 'stand-W', ground: 'generic-bowl-60k', kind: 'stand', stand: 3, from: -1, span: 2, tier: -1, label: 'OVEST' },
  { name: 'windy', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, wind: 1, pair: true, label: 'ALWAYS' },
  { name: 'still', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, wind: 0, pair: true, label: 'ALWAYS' },
  // Close in at full wind on the stand that showed heads coming through the
  // fabric, and on the ground whose normal used to point downward.
  { name: 'crowd-close', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, wind: 1, elevationDeg: 18, label: 'ALWAYS' },
  // A plain sheet, close in. Any seat colour inside it is something showing
  // through fabric that should be solid.
  { name: 'opaque-check', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, plain: true, elevationDeg: 22 },
  { name: 'wide-oval', ground: 'community-wide-oval-72k', kind: 'stand', stand: 1, from: 1, span: 4, tier: -1, wind: 1, label: 'OVAL' },
  // The same sheet carried round the corner into the next stand.
  { name: 'two-stands', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, stands: 2, from: 5, span: 5, tier: -1, label: 'ONE CITY' },
  { name: 'two-stands-upper', ground: 'generic-bowl-60k', kind: 'stand', stand: 1, stands: 2, from: 5, span: 6, tier: 1, label: 'ONE CITY' },
  { name: 'two-stands-hanging', ground: 'generic-bowl-60k', kind: 'hanging', stand: 0, stands: 2, from: 5, span: 5, tier: -1, label: 'ONE CITY' },
  // Halfway through each reveal. Both pay out DOWNWARD from a fixed top
  // edge — a rolled cover down the terracing, a flown sheet off its rigging
  // — so at a third of the way through each should be a short banner hanging
  // from where its full-length one starts, not a full one somewhere else.
  { name: 'reveal-stand-35', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, progress: 0.35, label: 'ALWAYS' },
  { name: 'reveal-hanging-35', ground: 'generic-bowl-60k', kind: 'hanging', stand: 0, from: -1, span: 2, tier: -1, progress: 0.35, label: 'CURVA' },
  { name: 'night', ground: 'generic-bowl-60k', kind: 'stand', stand: 0, from: -1, span: 3, tier: -1, tod: 'night', label: 'ALWAYS' },
  { name: 'steep-cauldron', ground: 'community-steep-cauldron-55k', kind: 'stand', stand: 0, from: -1, span: 3, tier: -1, label: 'CAULDRON' },
  { name: 'small-arena', ground: 'kingdom-arena-26k-rb', kind: 'stand', stand: 0, from: 0, span: 4, tier: -1, label: 'RIYADH' },
  { name: 'small-arena-low', ground: 'kingdom-arena-26k-rb', kind: 'stand', stand: 0, from: 0, span: 4, tier: -1, elevationDeg: 14, label: 'RIYADH' },
  { name: 'small-arena-one', ground: 'kingdom-arena-26k-rb', kind: 'stand', stand: 0, from: -1, span: 1, tier: -1, label: 'RIYADH' },
  { name: 'single-kop', ground: 'single-kop-40k', kind: 'stand', stand: 0, from: -1, span: 2, tier: -1, label: 'KOP' },
  // Signs: held at the front, held ten rows back over the heads in front,
  // tied to the fence, tied to an upper tier's balcony, the longest one at
  // the end of a stand, and half raised.
  { name: 'sign-front', ground: 'generic-bowl-60k', kind: 'sign', stand: 0, from: -1, span: 1, tier: 0, row: 0, at: -1, lengthM: 20, label: 'EAT MORE CARROTS' },
  { name: 'sign-row10', ground: 'generic-bowl-60k', kind: 'sign', stand: 0, from: -1, span: 1, tier: 0, row: 9, at: 4, lengthM: 12, label: 'PASSION LIBRE' },
  { name: 'sign-fence', ground: 'generic-bowl-60k', kind: 'sign', stand: 0, from: -1, span: 1, tier: 0, row: -1, at: 8, lengthM: 8, label: 'SB 2011' },
  { name: 'sign-balcony', ground: 'grand-oval-76k', kind: 'sign', stand: 1, from: -1, span: 1, tier: 1, row: -1, at: -1, lengthM: 30, label: 'ON EXIGE UN RECRUTEMENT' },
  // A tall sheet on a steep ground's balcony: the face under the lip leans
  // out towards the pitch, and the sheet has to hang clear of it.
  { name: 'sign-balcony-steep', ground: 'community-steep-cauldron-55k', kind: 'sign', stand: 0, from: -1, span: 1, tier: 1, row: -1, at: -1, lengthM: 12, aspect: 2 / 12, label: 'NO SURRENDER' },
  { name: 'sign-end-40', ground: 'single-kop-40k', kind: 'sign', stand: 1, from: -1, span: 1, tier: 0, row: 3, at: 0, lengthM: 40, label: 'ULTRAS PRESENTS' },
  { name: 'sign-raise-35', ground: 'generic-bowl-60k', kind: 'sign', stand: 0, from: -1, span: 1, tier: 0, row: 4, at: -1, lengthM: 12, progress: 0.35, label: 'RAISED' },
  // Al-Zawraa: four separate straight stands, gate boxes standing in them and
  // a tunnel portal under the Z. A banner here used to be sized on blocks that
  // were not there, laid on an end stand mixed with the side stands' tails,
  // and cut by every gate box it crossed. Each stand, over the tunnel, over
  // the gates, from low down, and the other two kinds.
  { name: 'zawraa-z-block', ground: 'al-zawraa-15k', kind: 'stand', stand: 1, from: -1, span: 1, tier: -1, label: 'ZAWRAA' },
  { name: 'zawraa-z-block-low', ground: 'al-zawraa-15k', kind: 'stand', stand: 1, from: -1, span: 1, tier: -1, elevationDeg: 8, label: 'ZAWRAA' },
  { name: 'zawraa-over-gates', ground: 'al-zawraa-15k', kind: 'stand', stand: 1, from: 1, span: 3, tier: -1, label: 'NAWARIS' },
  { name: 'zawraa-over-gates-low', ground: 'al-zawraa-15k', kind: 'stand', stand: 1, from: 1, span: 3, tier: -1, elevationDeg: 8, label: 'NAWARIS' },
  { name: 'zawraa-whole-side', ground: 'al-zawraa-15k', kind: 'stand', stand: 1, from: 0, span: 7, tier: -1, label: 'AL NAWARIS' },
  { name: 'zawraa-end-east', ground: 'al-zawraa-15k', kind: 'stand', stand: 0, from: -1, span: 3, tier: -1, label: 'ULTRAS' },
  { name: 'zawraa-end-west-low', ground: 'al-zawraa-15k', kind: 'stand', stand: 2, from: 0, span: 2, tier: -1, elevationDeg: 8, label: 'ULTRAS' },
  { name: 'zawraa-main', ground: 'al-zawraa-15k', kind: 'stand', stand: 3, from: 2, span: 3, tier: 0, label: 'BAGHDAD' },
  { name: 'zawraa-corner-block', ground: 'al-zawraa-15k', kind: 'stand', stand: 1, from: 6, span: 1, tier: -1, label: 'Z' },
  { name: 'zawraa-hanging', ground: 'al-zawraa-15k', kind: 'hanging', stand: 1, from: -1, span: 2, tier: -1, label: 'ZAWRAA' },
  { name: 'zawraa-sign', ground: 'al-zawraa-15k', kind: 'sign', stand: 0, from: -1, span: 1, tier: 0, row: 6, at: -1, lengthM: 14, label: 'AL ZAWRAA' },
  // What a flown banner hangs from: the roof's own leading edge, or poles.
  // The ropes were tied nine metres over the top row whatever was built
  // there, which at Al-Zawraa is above the roof.
  { name: 'rig-zawraa-end', ground: 'al-zawraa-15k', kind: 'hanging', stand: 0, from: 2, span: 1, tier: -1, aspect: 0.6, side: 1, poles: 0, label: 'ZAWRAA' },
  { name: 'rig-zawraa-end-wide', ground: 'al-zawraa-15k', kind: 'hanging', stand: 2, from: 1, span: 3, tier: -1, side: -1, poles: 0, label: 'ULTRAS' },
  { name: 'rig-zawraa-north', ground: 'al-zawraa-15k', kind: 'hanging', stand: 1, from: 2, span: 2, tier: -1, side: 1, poles: 0, label: 'NAWARIS' },
  { name: 'rig-zawraa-main', ground: 'al-zawraa-15k', kind: 'hanging', stand: 3, from: 3, span: 1, tier: -1, aspect: 1, side: -1, poles: 0, label: 'Z' },
  { name: 'rig-bowl', ground: 'generic-bowl-60k', kind: 'hanging', stand: 1, from: -1, span: 2, tier: -1, side: 1, poles: 0, label: 'ALWAYS' },
  { name: 'rig-bowl-fascia', ground: 'generic-bowl-60k', kind: 'hanging', stand: 0, from: -1, span: 3, tier: 1, side: -1, poles: 0, label: 'ALWAYS' },
  { name: 'rig-open-stand', ground: 'abha-stadium-20k-rb', kind: 'hanging', stand: 1, from: -1, span: 2, tier: -1, side: 1, poles: 2, label: 'ABHA' },
  { name: 'rig-front-roof', ground: 'san-mames-53k', kind: 'hanging', stand: 1, from: -1, span: 2, tier: -1, side: 1, poles: 0, label: 'ATHLETIC' },
  { name: 'zawraa-sign-fence', ground: 'al-zawraa-15k', kind: 'sign', stand: 1, from: -1, span: 1, tier: 0, row: -1, at: 3, lengthM: 10, label: 'NAWARIS' },
];

interface Shot {
  png: string;
  census: { banners: number; ropes: number; bars: number; poles: number; particles: number };
  penetration: number;
  bounds: { min: [number, number, number]; max: [number, number, number] } | null;
  focused: boolean;
  png2: string | null;
  travelled: number;
  cam: [number, number, number];
  error?: unknown;
}

const wanted = SHOTS.filter((s) => !filter || s.name.includes(filter) || s.ground.includes(filter));
if (wanted.length === 0) throw new Error(`no shot matches "${filter}"`);

const vite: ViteDevServer = await createServer({ root: ROOT, server: { port: 5233, host: '127.0.0.1' }, logLevel: 'error' });
await vite.listen(5233);
const browser = await chromium
  .launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
  .catch(() => chromium.launch());
const page: Page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.error('  page error:', e.message.slice(0, 300)));
await page.goto('http://127.0.0.1:5233/scripts/banner-shots.html', { waitUntil: 'networkidle', timeout: 240000 });
await page.waitForFunction(() => (window as never as { __ready?: boolean }).__ready === true, { timeout: 240000 });

// Only a full run clears the folder. A filtered run is someone iterating on
// one shot, and wiping the other fourteen while they do it means the contact
// sheet they were comparing against is gone.
if (!filter && existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(OUT, { recursive: true });

let bad = 0;
console.log('shot'.padEnd(26) + 'banners'.padStart(8) + 'bars'.padStart(6) + 'ropes'.padStart(7) + 'in-stand'.padStart(10) + '   size (w x h x d, m)');
for (const s of wanted) {
  const r = (await page.evaluate(
    (spec) => (window as never as { __shoot: (a: unknown) => Promise<unknown> }).__shoot(spec),
    s as unknown,
  )) as Shot;
  if (r.error) { console.error(`${s.name}: ${String(r.error).slice(0, 200)}`); bad++; continue; }
  writeFileSync(`${OUT}/${s.name}.png`, Buffer.from(r.png.split(',')[1], 'base64'));
  if (r.png2) writeFileSync(`${OUT}/${s.name}-later.png`, Buffer.from(r.png2.split(',')[1], 'base64'));

  const b = r.bounds;
  const dims = b
    ? `${(b.max[0] - b.min[0]).toFixed(0)} x ${(b.max[1] - b.min[1]).toFixed(0)} x ${(b.max[2] - b.min[2]).toFixed(0)}`
    : '—';
  const flags: string[] = [];
  if (r.census.banners !== 1) flags.push(`BANNERS ${r.census.banners}`);
  // Zero by construction. A non-zero figure means the construction is not
  // what I think it is, which is the only interesting failure left.
  if (r.penetration > 0.001) flags.push(`IN-STAND ${r.penetration.toFixed(3)} m`);
  if (!r.focused) flags.push('NO-FOCUS');
  if (s.poles !== undefined && r.census.poles !== s.poles) flags.push(`POLES ${r.census.poles}, wanted ${s.poles}`);
  if (!b) flags.push('NO-BOUNDS');
  // A sign is a metre tall, and a third of the way up less than half that.
  else if (b.max[1] - b.min[1] < (s.kind === 'sign' ? 0.3 : 1)) flags.push('FLAT');
  if (flags.length) bad++;
  console.log(
    s.name.padEnd(26) + String(r.census.banners).padStart(8) + String(r.census.bars).padStart(6) +
    String(r.census.ropes).padStart(7) + r.penetration.toFixed(3).padStart(10) + '   ' + dims +
    `  cam(${r.cam.map((v) => v.toFixed(0)).join(',')})` +
    (s.pair ? '  (+ -later.png, 0.9 s on)' : '') +
    (flags.length ? '   ' + flags.join(' ') : ''),
  );
}

await browser.close();
await vite.close();
console.log(`\n${wanted.length} shot(s) -> preview-out/banners`);
if (bad) {
  console.error(`${bad} shot(s) flagged`);
  process.exitCode = 1;
}
