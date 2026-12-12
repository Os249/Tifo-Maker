import { generateSeatMap } from '../src/core/seatmap';
import { DEFAULT_TEMPLATE } from '../src/core/template';
import { LA_LIGA } from '../src/core/laLiga';
import { DesignStore } from '../src/core/design';
import { floodFill } from '../src/core/tools';

const t0 = performance.now();
const map = generateSeatMap(DEFAULT_TEMPLATE);
console.log('seats:', map.count, '| gen ms:', (performance.now() - t0).toFixed(1));

let withL = 0, withR = 0, withU = 0, withD = 0, badRef = 0;
for (let i = 0; i < map.count; i++) {
  const [l, r, d, u] = [map.neighbors[i*4], map.neighbors[i*4+1], map.neighbors[i*4+2], map.neighbors[i*4+3]];
  if (l >= 0) withL++; if (r >= 0) withR++; if (d >= 0) withD++; if (u >= 0) withU++;
  for (const n of [l, r, d, u]) if (n >= map.count) badRef++;
}
console.log('neighbor coverage L/R/D/U %:',
  (100*withL/map.count).toFixed(1), (100*withR/map.count).toFixed(1),
  (100*withD/map.count).toFixed(1), (100*withU/map.count).toFixed(1), '| bad refs:', badRef);

const sections = new Set<number>();
for (let i = 0; i < map.count; i++) sections.add(map.sectionOf[i]);
console.log('sections:', sections.size, '| tiers:', new Set(map.tierOf).size);

const store = new DesignStore(map, ['#262a33','#1c5fd9','#f2f1ec','#e8b73a']);
store.cells.fill(1);
const t1 = performance.now();
store.beginStroke();
const dirtySec = floodFill(store, map, 0, 2, 'section');
store.commitStroke();
console.log('section fill: changed', dirtySec.length, 'seats in', (performance.now()-t1).toFixed(2), 'ms');

const t2 = performance.now();
store.beginStroke();
const dirtyAll = floodFill(store, map, map.count >> 1, 3, 'global');
store.commitStroke();
console.log('global fill (tier-bounded): changed', dirtyAll.length, 'seats in', (performance.now()-t2).toFixed(2), 'ms');

console.log('undo works:', (store.undo(), store.cells[map.count >> 1] === 1));
const bytes = store.toState().cells.byteLength;
console.log('design state bytes:', bytes);

// --- Phase 2 geometry sanity: pos3 must describe a plausible bowl ---
let minEl = Infinity, maxEl = -Infinity, minR = Infinity, maxR = -Infinity;
for (let i = 0; i < map.count; i++) {
  const x = map.pos3[i*3], y = map.pos3[i*3+1], z = map.pos3[i*3+2];
  const r = Math.hypot(x, z);
  if (y < minEl) minEl = y; if (y > maxEl) maxEl = y;
  if (r < minR) minR = r; if (r > maxR) maxR = r;
}
console.log('elevation m:', minEl.toFixed(1), '→', maxEl.toFixed(1),
  '| radial m:', minR.toFixed(1), '→', maxR.toFixed(1));
const lowerFrontOk = minEl > 0.5 && minEl < 3;
const upperTopOk = maxEl > 20 && maxEl < 35;
const pitchClearOk = minR > Math.hypot(52.5, 34); // first row outside pitch corner
console.log('bowl plausibility: front row:', lowerFrontOk, '| top row:', upperTopOk, '| pitch clearance:', pitchClearOk);

// --- Image import: pure quantizer + seat application ---
import { applyGridToSeats, fitRect, quantizePixels } from '../src/core/importImage';

// 50% gray against a white/black palette: dithering must produce a MIX,
// plain quantization must collapse to a single index.
const gw = 64, gh = 16;
const gray = new Uint8ClampedArray(gw * gh * 4);
for (let p = 0; p < gw * gh; p++) { gray.set([128,128,128,255], p*4); }
const pal = ['#262a33', '#f2f1ec', '#16161a'];
const dithered = quantizePixels(gray, gw, gh, pal, { dither: true, alphaThreshold: 128 });
const flat = quantizePixels(gray, gw, gh, pal, { dither: false, alphaThreshold: 128 });
const counts = (a: Int16Array) => { const m = new Map<number, number>(); for (const v of a) m.set(v, (m.get(v)??0)+1); return m; };
const dc = counts(dithered), fc = counts(flat);
const mixOk = (dc.get(1)??0) > gw*gh*0.2 && (dc.get(2)??0) > gw*gh*0.2;
console.log('dither mixes 50% gray:', mixOk, [...dc.entries()].map(([k,v])=>`${k}:${v}`).join(' '), '| flat collapses:', fc.size === 1);

// Transparent pixels are skipped, never painted.
const half = new Uint8ClampedArray(gw * gh * 4);
for (let p = 0; p < gw * gh; p++) half.set([200,40,40, p % gw < gw/2 ? 255 : 0], p*4);
const hq = quantizePixels(half, gw, gh, pal, { dither: true, alphaThreshold: 128 });
let alphaOk = true;
for (let p = 0; p < gw * gh; p++) if ((p % gw >= gw/2) !== (hq[p] === -1)) alphaOk = false;
console.log('alpha skip respected:', alphaOk);

// Stamp a left/right split grid onto the bowl and verify placement + undo.
store.cells.fill(1);
const vp = { x: 0, y: map.bounds.minY, width: 4000, height: map.bounds.maxY - map.bounds.minY };
const target = fitRect(2, 1, { ...vp, x: 1000, width: 800, height: 200, y: 100 });
const split = new Int16Array([2, 3]);
store.beginStroke();
const stamped = applyGridToSeats(store, map, split, 2, 1, target);
store.commitStroke();
let placeOk = stamped.length > 0;
for (const i of stamped) {
  const x = map.xy[i*2];
  const expect = x < target.x + target.width/2 ? 2 : 3;
  if (store.cells[i] !== expect) { placeOk = false; break; }
}
store.undo();
const undoOk = stamped.every(i => store.cells[i] === 1);
console.log('grid stamped onto', stamped.length, 'seats correctly:', placeOk, '| import undo:', undoOk);

// --- Mirror map: coverage and involution (mirror of mirror = self) ---
let mirrored = 0, involutionFail = 0, rowFail = 0;
for (let i = 0; i < map.count; i++) {
  const m = map.mirrorOf[i];
  if (m < 0) continue;
  mirrored++;
  if (map.mirrorOf[m] !== i) involutionFail++;
  if (map.rowOf[m] !== map.rowOf[i]) rowFail++;
}
console.log('mirror coverage:', (100*mirrored/map.count).toFixed(1) + '%',
  '| involution failures:', involutionFail, '| cross-row failures:', rowFail);

// --- Legibility: thin strokes flagged, thick blocks pass ---
import { findFragileSeats } from '../src/core/analysis';
store.cells.fill(1);
console.log('uniform base fragile count:', findFragileSeats(store.cells, map).length);

// Paint a 1-seat-tall horizontal line: every painted seat should be fragile.
const lineRow = 10;
const lineSeats: number[] = [];
for (let i = 0; i < map.count; i++) {
  if (map.rowOf[i] === lineRow && map.uv[i*2] > 0.2 && map.uv[i*2] < 0.23) {
    store.cells[i] = 2; lineSeats.push(i);
  }
}
const fragLine = findFragileSeats(store.cells, map);
const lineAllFlagged = lineSeats.every(i => fragLine.includes(i));
console.log('1-tall line:', lineSeats.length, 'seats, all flagged:', lineAllFlagged);

// Thicken to 5 rows: interior must pass, fragile count must collapse.
for (let i = 0; i < map.count; i++) {
  const r = map.rowOf[i];
  if (r >= 8 && r <= 12 && map.uv[i*2] > 0.2 && map.uv[i*2] < 0.23) store.cells[i] = 2;
}
const fragBlock = findFragileSeats(store.cells, map);
console.log('after thickening to 5 rows, fragile count:', fragBlock.length,
  '(was', fragLine.length + ')');

// --- Pattern presets: deterministic, valid indices, real color mixes ---
import { PATTERN_PRESETS } from '../src/core/patterns';
for (const preset of PATTERN_PRESETS) {
  const fn1 = preset.cellAt(map);
  const fn2 = preset.cellAt(map);
  const counts = new Map<number, number>();
  let deterministic = true;
  for (let i = 0; i < map.count; i++) {
    const v = fn1(i);
    if (fn2(i) !== v) deterministic = false;
    if (v < 0 || v > 3) throw new Error(`${preset.id}: index ${v} out of palette`);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const twoColor = !['solid', 'border'].includes(preset.id);
  const mixOk = !twoColor || ((counts.get(1) ?? 0) > map.count * 0.2 && (counts.get(2) ?? 0) > map.count * 0.2);
  if (!deterministic || !mixOk) throw new Error(`${preset.id} failed (det=${deterministic}, mix=${mixOk})`);
}
const tiersFn = PATTERN_PRESETS.find(p => p.id === 'tiers')!.cellAt(map);
let tiersOk = true;
for (let i = 0; i < map.count; i++) if (tiersFn(i) !== (map.tierOf[i] === 0 ? 1 : 2)) tiersOk = false;
console.log('patterns:', PATTERN_PRESETS.length, 'presets deterministic + balanced | tier split matches tierOf:', tiersOk);

// --- maskFromAlpha + seam wrap-around stamping ---
import { maskFromAlpha } from '../src/core/importImage';
const mp = new Uint8ClampedArray(4 * 4); // 2x2: opaque, transparent, opaque, transparent
mp.set([255,255,255,255], 0); mp.set([255,255,255, 40], 4);
mp.set([255,255,255,200], 8); mp.set([255,255,255,  0], 12);
const mask = maskFromAlpha(mp, 2, 2, 5);
console.log('alpha mask:', mask[0] === 5 && mask[1] === -1 && mask[2] === 5 && mask[3] === -1);

// Target rect crossing the bowl seam (x: 3900..4100 with width 4000 wrap):
store.cells.fill(1);
const seamTarget = { x: 3900, y: map.bounds.minY, width: 200, height: map.bounds.maxY - map.bounds.minY + 1 };
const solidGrid = new Int16Array([2]);
store.beginStroke();
const seamDirty = applyGridToSeats(store, map, solidGrid, 1, 1, seamTarget, 4000);
store.commitStroke();
let leftOfSeam = 0, rightOfSeam = 0, outside = 0;
for (const i of seamDirty) {
  const x = map.xy[i*2];
  if (x >= 3900) rightOfSeam++;
  else if (x < 100) leftOfSeam++;
  else outside++;
}
console.log('seam wrap: painted', seamDirty.length, 'seats | before seam:', rightOfSeam,
  '| wrapped past u=0:', leftOfSeam, '| leaked outside:', outside);

// --- Arc layout (pure geometry behind arched text) ---
import { arcLayout } from '../src/core/text';
const widths = [10, 10, 10];
const up = arcLayout(widths, 20, Math.PI / 2);
const apx = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) < tol;
// Symmetry: middle glyph level and unrotated, outer pair mirrored.
const symOk =
  apx(up.glyphs[1].rotation, 0) &&
  apx(up.glyphs[0].rotation, -up.glyphs[2].rotation) &&
  apx(up.glyphs[0].y, up.glyphs[2].y) &&
  apx(up.glyphs[0].x + up.glyphs[2].x, up.width);
// Arch up: ends sit LOWER (larger canvas y) than the middle.
const archUpOk = up.glyphs[0].y > up.glyphs[1].y;
// Bow down mirrors vertically.
const down = arcLayout(widths, 20, -Math.PI / 2);
const bowDownOk = down.glyphs[0].y < down.glyphs[1].y;
// Arc-length preservation: R * delta-phi between neighbors == advance width.
const R = 30 / (Math.PI / 2);
const spacingOk = apx(R * (up.glyphs[1].rotation - up.glyphs[0].rotation), 10, 1e-9);
// Chord is shorter than the flat run for a bent arc.
const chordOk = up.width - 2 * 15 < 30;
console.log('arc layout - symmetry:', symOk, '| arch up:', archUpOk, '| bow down:', bowDownOk,
  '| spacing preserved:', spacingOk, '| chord < flat:', chordOk);

// --- Multi-template generation + tier-limited stamping ---
import { TEMPLATES } from '../src/core/template';
for (const tpl of TEMPLATES) {
  const m2 = generateSeatMap(tpl);
  const tiers = new Set(m2.tierOf).size;
  if (m2.count < 1000 || tiers !== tpl.tiers.length) throw new Error(`${tpl.id} bad generation`);
  console.log(`template ${tpl.id}: ${m2.count.toLocaleString()} seats, ${tiers} tier(s)`);
}

// accept predicate: stamp a full-bowl rect limited to the upper tier only
store.cells.fill(1);
const fullRect = { x: 0, y: map.bounds.minY, width: 4000, height: map.bounds.maxY - map.bounds.minY + 1 };
store.beginStroke();
const tierDirty = applyGridToSeats(
  store, map, new Int16Array([2]), 1, 1, fullRect, undefined, (i) => map.tierOf[i] === 1,
);
store.commitStroke();
let upperPainted = 0, lowerTouched = 0;
for (const i of tierDirty) (map.tierOf[i] === 1 ? upperPainted++ : lowerTouched++);
const upperTotal = Array.from(map.tierOf).filter(t => t === 1).length;
console.log('tier-limited stamp: painted', upperPainted, '/', upperTotal, 'upper seats | lower touched:', lowerTouched);

// --- Reveal orderings + GIF encoder ---
import { buildReveal, REVEAL_PRESETS } from '../src/core/reveal';
import { encodeGif, renderRevealFrames } from '../src/core/gif';
import { DesignStore as DS2 } from '../src/core/design';

for (const preset of REVEAL_PRESETS) {
  const d = buildReveal(map, preset.id);
  let lo = Infinity, hi = -Infinity;
  for (const v of d) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (preset.id !== 'instant' && preset.id !== 'drum-call' && (lo < 0 || hi > 1 || hi - lo < 0.5))
    throw new Error(`reveal ${preset.id} bad range ${lo}..${hi}`);
}
console.log('reveals:', REVEAL_PRESETS.length, 'orderings span [0,1]');

// sweep-lr must monotonically increase with u
const dl = buildReveal(map, 'sweep-lr');
let mono = true;
for (let i = 1; i < map.count; i++) {
  if (map.uv[i*2] > map.uv[(i-1)*2] + 0.01 && dl[i] < dl[i-1] - 0.01) { mono = false; break; }
}
console.log('sweep-lr tracks u:', mono);

// --- The drum call (Saudi style): 3 hits → every card up; 3 hits → every card down ---
{
  const { drumCallPlan, drumCallPlanForLength, drumCallVisibility, drumCallBeat, DRUM_CALL, DRUM_CALL_MIN_LENGTH } = await import('../src/core/drumCall');
  const { revealVisibilityAt, revealEndsHidden } = await import('../src/core/reveal');
  const { evalTimeline } = await import('../src/render/simulator/timeline');
  const { revealVisibility, REVEAL_MODES } = await import('../src/render/simulator/choreo');
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  const p1 = drumCallPlan();
  if (p1.hits.length !== 6) throw new Error(`a one-cycle call is six hits, got ${p1.hits.length}`);
  const upHits = p1.hits.filter((h) => h.phase === 'up');
  if (upHits.map((h) => h.count).join() !== '1,2,3') throw new Error('the lift is counted 1, 2, 3');
  for (let k = 1; k < p1.hits.length; k++) {
    const gap = p1.hits[k].t - p1.hits[k - 1].t;
    if (p1.hits[k].phase === p1.hits[k - 1].phase && !near(gap, p1.beat)) throw new Error(`hits in a count are a beat apart, got ${gap}`);
  }
  if (!near(p1.ups[0], upHits[2].t + p1.beat)) throw new Error('the cards go up on the beat after the third hit');
  const downHits = p1.hits.filter((h) => h.phase === 'down');
  if (!near(downHits[0].t, p1.ups[0] + p1.hold)) throw new Error('the drop count starts when the hold ends');
  if (!near(p1.downs[0], downHits[2].t + p1.beat)) throw new Error('the cards come down on the beat after the third hit');
  if (p1.hits[0].t <= 0) throw new Error('there is a moment of quiet before the first hit');

  // Every seat: down before the lift, up through the hold, down after the drop.
  const allAt = (plan: typeof p1, t: number): { up: number; down: number } => {
    let up = 0, down = 0;
    for (let i = 0; i < map.count; i++) {
      const v = drumCallVisibility(plan, i, t);
      if (v >= 1) up++; else if (v <= 0) down++;
    }
    return { up, down };
  };
  const settle = p1.jitter + p1.lift + 1e-3;
  if (allAt(p1, upHits[2].t + 0.01).down !== map.count) throw new Error('nobody lifts on the third hit itself');
  if (allAt(p1, p1.ups[0] + settle).up !== map.count) throw new Error('the whole stand is up once the slowest fan has lifted');
  if (allAt(p1, p1.ups[0] + p1.hold * 0.5).up !== map.count) throw new Error('every card stays up through the hold');
  if (allAt(p1, p1.downs[0] - 0.01).up !== map.count) throw new Error('nobody drops before the beat');
  if (allAt(p1, p1.downs[0] + settle).down !== map.count) throw new Error('every card is down after the drop');
  if (allAt(p1, p1.duration).down !== map.count) throw new Error('the call ends on an empty stand');
  // "At once" is a crowd: most of the stand inside a tenth of a second, a few late.
  const early = allAt(p1, p1.ups[0] + p1.lift + 0.1).up / map.count;
  const mid = allAt(p1, p1.ups[0] + 0.02);
  if (early < 0.6) throw new Error(`most of the stand should be up within 0.1 s of the beat, got ${(early * 100).toFixed(0)}%`);
  if (mid.up === map.count) throw new Error('the lift should be a crowd, not a switch: someone is always a little late');
  if (settle > 0.5) throw new Error('the whole stand is up within half a second');

  // More than once round: down between cycles, and never overlapping.
  const p2 = drumCallPlan({ times: 2, hold: 3 });
  if (p2.hits.length !== 12 || p2.ups.length !== 2) throw new Error('twice round is twelve hits and two lifts');
  if (p2.hits.filter((h) => h.cycle === 1)[0].t <= p2.downs[0] + p2.jitter + p2.lift) throw new Error('the second count starts after the first drop has settled');
  if (allAt(p2, (p2.downs[0] + settle + p2.hits[6].t) / 2).down !== map.count) throw new Error('the stand is empty between cycles');
  if (allAt(p2, p2.ups[1] + settle).up !== map.count) throw new Error('the second lift brings it all back');
  // Clamping, not throwing.
  const wild = drumCallPlan({ hold: -5, times: 99, beat: Number.NaN });
  if (wild.hold !== DRUM_CALL.minHold || wild.times !== DRUM_CALL.maxTimes || wild.beat !== DRUM_CALL.beat) throw new Error('out-of-range settings clamp');
  // The editor's length control: the length is the whole call.
  for (const len of [DRUM_CALL_MIN_LENGTH, 9, 16]) {
    const pl = drumCallPlanForLength(len);
    if (Math.abs(pl.duration - len) > 1e-6) throw new Error(`a ${len}s drum call lasts ${pl.duration}s`);
  }
  // The beat indicator counts 1, 2, 3 and empties after the cards move.
  const b2 = drumCallBeat(p1, p1.hits[1].t + 0.01);
  if (b2.count !== 2 || b2.phase !== 'up') throw new Error('two hits in, the count reads 2');
  if (drumCallBeat(p1, p1.ups[0] + 1).count !== 0) throw new Error('the count empties once the cards are up');
  if (drumCallBeat(p1, downHits[2].t + 0.01).phase !== 'down') throw new Error('the drop count reads as the drop');
  // The shared reveal function: the editor, the GIF and the 3D export agree.
  const zero = new Float32Array(map.count);
  if (!revealEndsHidden('drum-call') || revealEndsHidden('sweep-lr')) throw new Error('only the drum call ends with the picture gone');
  const len = 9, pl9 = drumCallPlanForLength(len);
  const at = (clock: number): number => { const f = revealVisibilityAt('drum-call', zero, clock, 0.08, len); let n = 0; for (let i = 0; i < map.count; i++) n += f(i); return n / map.count; };
  if (at(0) !== 0 || at(1) !== 0 || at((pl9.ups[0] + pl9.hold / 2) / pl9.duration) !== 1) throw new Error('the drum-call reveal is down, up, down');
  // Match Day: the same model, held on either side of its cue in a show.
  const mdVis = revealVisibility(map, 'drum-call', (p1.ups[0] + 1) / p1.duration, p1);
  if (mdVis(0) !== 1) throw new Error('Match Day draws the same call');
  const tl = { duration: 20, cues: [{ kind: 'reveal' as const, start: 2, dur: p1.duration, mode: 'drum-call' as const, drum: p1 }] };
  const before = evalTimeline(tl, 1, 0.9).reveal, after = evalTimeline(tl, 2 + p1.duration + 3, 2 + p1.duration + 2.9).reveal;
  if (!before || before.progress !== 0 || !after || after.progress !== 1) throw new Error('a show holds the stand empty before its drum call and after it');
  if (!REVEAL_MODES.some((m) => m.id === 'drum-call')) throw new Error('Match Day offers the drum call');
  // The flat GIF: empty, then the picture, then empty again.
  const dstore = new DS2(map, ['#262a33','#1c5fd9','#f2f1ec','#e8b73a']);
  dstore.cells.fill(1);
  const dg = renderRevealFrames(map, dstore, { reveal: 'drum-call', width: 120, frames: 30, fps: 3, fade: 0.08, lengthSec: 10 });
  const gray = (f: Uint8Array): number => f.filter((x) => x === 0).length / f.length;
  const midFrame = dg.frames[Math.round(((drumCallPlanForLength(10).ups[0] + 2) / 10) * 29)];
  if (!(gray(dg.frames[0]) > gray(midFrame) && gray(dg.frames[29]) > gray(midFrame))) throw new Error('the drum-call GIF goes empty → picture → empty');
  // Wiring: every hit reaches the tabl, and both panels name it in both languages.
  const { readFileSync: dcRead } = await import('node:fs');
  const idx = dcRead('src/render/simulator/index.ts', 'utf8');
  // Booked ahead on the audio clock, never fired on a frame: a slow frame
  // would land three hits of a count on top of each other.
  if (!/this\.tlLoop = loop;[\s\S]{0,80}this\.bookDrumHits\(\)/.test(idx) || !/this\.atmosphere\.drumHit\(c\.effect === 'drum-hit-3', inSec, from\)/.test(idx)) throw new Error('drum-hit cues must be booked on the audio clock, at their own time, when the show starts');
  if (!/BOOKED_EFFECTS = new Set<EffectName>\(\['drum-hit', 'drum-hit-3', 'ooh', 'ooh-drop'\]\)/.test(idx) || !/this\.atmosphere\.ooh\(inSec, c\.effect === 'ooh-drop', from\)/.test(idx)) throw new Error('the stand\'s "Oooh" must be booked on the audio clock like the drum');
  if (/e === 'drum-hit'|e === 'ooh'/.test(idx)) throw new Error('booked sounds must not also fire on the frame that crosses them');
  // The Oooh is "Full stadium" (Osamah's pick, option D): choir + wash across
  // five positions with an echo, about a second long — not the buzzy 8-saw one.
  {
    const atmo = dcRead('src/render/simulator/atmosphere.ts', 'utf8');
    const ooh = atmo.slice(atmo.indexOf('function crowdOoh('), atmo.indexOf('export function buildAtmosphere('));
    const ok = /for \(const pan of \[-0\.9, -0\.45, 0, 0\.45, 0\.9\]\)/.test(ooh) && /for \(let v = 0; v < 9; v\+\+\)/.test(ooh)
      && /const dur = drop \? 1\.5 : 1\.3;/.test(ooh) && /p\.connect\(send\)\.connect\(echo\)/.test(ooh) && /stadiumImpulse\(ctx\)/.test(atmo);
    if (!ok) throw new Error('the Oooh must be the chosen "Full stadium" sound: five positions, choir + wash, echo, 1.3 s');
  }
  // The "Oooh" lands ON the beat the cards go up — not a roar a quarter of a
  // second later — and the call has no applause (it sounded like a fault).
  const cueSrc = idx.slice(idx.indexOf('  drumCallCues('), idx.indexOf('  private beginDrumShow('));
  if (!/start: start \+ up, effect: 'ooh'/.test(cueSrc) || !/start: start \+ plan\.downs\[k\], effect: 'ooh-drop'/.test(cueSrc)) throw new Error('the Oooh is on the lift and the drop, exactly');
  if (/'applause'|'roar'/.test(cueSrc)) throw new Error('the drum call has no roar-later and no applause');
  // The terrace drum is handed back only once the call is over.
  if (!/stopTimeline\(false, false\)/.test(idx) || !/this\.releaseDrumLoop\(\);\s*return;/.test(idx)) throw new Error('the terrace drum waits for the design to settle back');
  if (!/drumHit\([^)]*\)[^{]*\{[\s\S]{0,700}tablHit\(/.test(dcRead('src/render/simulator/atmosphere.ts', 'utf8'))) throw new Error('the Match Day drum hit is the tabl');
  const ov = dcRead('src/render/simulator/overlay.ts', 'utf8');
  for (const m of REVEAL_MODES) {
    const i = ov.indexOf(`'${m.labelKey}':`);
    if (i < 0 || !/\ben:[\s\S]*\bar:/.test(ov.slice(i, i + 300))) throw new Error(`Match Day reveal "${m.id}" needs en + ar`);
  }
  const i18nDc = (dcRead('src/ui/i18n/strings.ts', 'utf8') + dcRead('src/ui/i18n/maps.ts', 'utf8') + dcRead('src/ui/i18n.ts', 'utf8'));
  for (const k of ['rev.drum', 'ed.reveal.drum.hint', 'ed.reveal.drum.sound', 'ed.reveal.pause']) {
    const i = i18nDc.indexOf(`'${k}':`);
    if (i < 0 || !/\ben:[\s\S]*\bar:/.test(i18nDc.slice(i, i + 600))) throw new Error(`"${k}" needs en + ar`);
  }
  console.log(`drum call: 3 hits → up on the 4th beat, ${(early * 100).toFixed(0)}% of the stand inside 0.1 s, all up by ${settle.toFixed(2)} s; held, dropped, repeated; editor = GIF = 3D = Match Day`);
}

// GIF: encode a few frames, check header/trailer and non-trivial size
const gstore = new DS2(map, ['#262a33','#1c5fd9','#f2f1ec','#e8b73a']);
gstore.cells.fill(1);
for (let i = 0; i < map.count; i += 3) gstore.cells[i] = 2;
const { frames, w, h, table } = renderRevealFrames(map, gstore, { reveal:'sweep-lr', width:240, frames:8, fps:16, fade:0.08 });
const gif = encodeGif(frames, w, h, table, 6);
const headerOk = gif[0]===0x47 && gif[1]===0x49 && gif[2]===0x46; // "GIF"
const trailerOk = gif[gif.length-1]===0x3b;
const f0Gray = frames[0].filter(x => x===0).length, fLastGray = frames[frames.length-1].filter(x => x===0).length;
console.log('gif:', w+'x'+h, frames.length, 'frames,', gif.length, 'bytes | header:', headerOk, '| trailer:', trailerOk,
  '| frame0 gray', f0Gray, '> last gray', fLastGray, '=', f0Gray > fLastGray);

// --- Production logistics computations ---
import { productionSummary as prodSum, seatManifestCsv as manifestCsv, colorFamily as cFamily } from '../src/core/production';
{
  const pal = ['#262a33', '#1c5fd9', '#f2f1ec', '#e8b73a'];
  const c = new Uint8Array(map.count);
  for (let i = 0; i < map.count; i++) c[i] = i % 2 === 0 ? 1 : i % 4 === 1 ? 2 : 0;
  const s = prodSum(c, pal, { cardsPerBag: 100 });
  const consistent = s.totalCards + s.emptySeats === s.seatCount;
  const bagsOk = s.colors.reduce((a, x) => a + x.bags, 0) === s.totalBags;
  const csv = manifestCsv(c, pal, map, { includeEmpty: false });
  const csvRows = csv.split('\n').length - 1;
  console.log('production: cards+empty=seats', consistent, '| bag sum', bagsOk,
    '| csv rows', csvRows, '=== totalCards', csvRows === s.totalCards,
    '| families', cFamily('#1c5fd9'), cFamily('#f2f1ec'));
  if (!consistent || !bagsOk || csvRows !== s.totalCards) throw new Error('production computation invariant failed');
}

// --- Roof geometry, and the sparkle default ---------------------------------
// The roof is shell-only, so the invariant that matters most is a negative one:
// it must not have moved a single seat. The rest is coverage behaving the way
// a tifo region of the same name behaves.
import { readFileSync as roofRead } from 'node:fs';
import { STADIUM_CATALOG as ROOF_CATALOG } from '../src/core/stadiumCatalog';
import { arcU, coverageMask, ROOF_DEFAULTS } from '../src/render/simulator/roof';
{
  const VALID = ['none', 'ring', 'sides', 'ends', 'north', 'south', 'east', 'west'];
  for (const s of ROOF_CATALOG) {
    const r = s.template.roof;
    if (!r) continue;
    if (r.coverage && !VALID.includes(r.coverage)) throw new Error(`${s.id}: bad roof coverage ${r.coverage}`);
    if (r.reach !== undefined && (r.reach < 0 || r.reach > 1)) throw new Error(`${s.id}: roof reach out of 0..1`);
  }

  // Coverage must partition the bowl the way the stand names do: one stand is a
  // quarter of the PERIMETER, 'sides' and 'ends' are halves, 'ring' is all of it.
  // Measured by arc length, not by counting kept samples — samples are uniform in
  // the angle parameter, which runs fast down the flat sides of a superellipse
  // and slow round the ends, so a sample count says east is 28% of a bowl where
  // it is exactly 25% of the perimeter.
  const { a, b, exponent: p } = ROOF_CATALOG[0].template.plan;
  const us = arcU(a, b, p);
  const share = (c: Parameters<typeof coverageMask>[3]): number => {
    const m = coverageMask(a, b, p, c);
    let len = 0;
    for (let i = 0; i < m.length; i++) {
      if (!m[i]) continue;
      const next = us[(i + 1) % us.length] + (i + 1 === us.length ? 1 : 0);
      len += next - us[i];
    }
    return len;
  };
  const near = (x: number, want: number): boolean => Math.abs(x - want) < 0.01;
  const covOk = near(share('ring'), 1) && share('none') === 0 &&
    near(share('sides'), 0.5) && near(share('ends'), 0.5) &&
    near(share('west'), 0.25) && near(share('north'), 0.25);
  const masks = (['north', 'south', 'east', 'west'] as const).map((c) => coverageMask(a, b, p, c));
  const partitions = masks[0].every((_, i) => masks.filter((m) => m[i]).length === 1);
  const sides = coverageMask(a, b, p, 'sides');
  const [n, so, e, w] = masks;
  const groupsOk = sides.every((v, i) => v === (e[i] || w[i])) &&
    coverageMask(a, b, p, 'ends').every((v, i) => v === (n[i] || so[i]));
  // East straddles the seam, exactly as the tifo compiler has it.
  const seamOk = e[0] === true;
  console.log('roof coverage: quarters/halves by arc length', covOk,
    '| four stands partition the ring', partitions, '| groups agree', groupsOk, '| east owns the seam', seamOk);
  if (!covOk || !partitions || !groupsOk || !seamOk) throw new Error('roof coverage masks do not match the stand split');

  // Seat maps must be untouched by roofs. These counts were measured before the
  // roof existed; a roof that changes one of them is a roof that moved a seat.
  const EXPECT: Record<string, number> = {
    'generic-bowl-60k': 60832, 'single-kop-40k': 39700, 'grand-oval-76k': 75984,
    'community-grand-national-80k': 90990, 'community-steep-cauldron-55k': 60834,
    'community-compact-wall-30k': 38756, 'community-desert-arena-68k': 74008,
    'community-roaring-terraces-48k': 48044, 'community-cauldron-dome-62k': 78648,
    'community-wide-oval-72k': 91284, 'community-jewel-jeddah-62k': 61572,
    'community-alawwal-park-25k': 24652, 'community-kingdom-arena-28k': 26052,
  };
  let moved = 0;
  for (const s of ROOF_CATALOG) {
    const want = EXPECT[s.id];
    if (want === undefined) continue;
    if (generateSeatMap(s.template).count !== want) moved++;
  }
  console.log('roofs moved no seats:', moved === 0, `(${Object.keys(EXPECT).length} templates)`);
  if (moved) throw new Error(`${moved} template(s) changed seat count after the roof change`);

  // Phone lights (and every other accessory) must start OFF, every time. They
  // moved from a checkbox in Atmosphere to a level in Accessories; the promise
  // did not move: several places have to agree, and any one of them drifting
  // quietly turns something on for every visitor.
  const overlaySrc = roofRead('src/render/simulator/overlay.ts', 'utf8');
  const simSrc = roofRead('src/render/simulator/index.ts', 'utf8');
  const offByDefault = /\n\s*acc:\s*noAccessories\(\),/.test(overlaySrc);
  const applied = /sim\.setAccessories\(state\.acc\)/.test(overlaySrc);
  const toggleable = /setAccessory\(kind: AccessoryKind, level: AccessoryLevel\)/.test(simSrc);
  const noPersist = !/\bacc\b[^\n]*localStorage|localStorage[^\n]*\bacc\b|accessor[^\n]*localStorage/.test(overlaySrc);
  const oldSwitchGone = !/setSparkles\(state\.sparkles\)|sparklesChk/.test(overlaySrc);
  console.log('phone lights: default off', offByDefault, '| applied on rebuild', applied,
    '| settable', toggleable, '| never persisted', noPersist, '| old switch gone', oldSwitchGone);
  if (!offByDefault || !applied || !toggleable || !noPersist || !oldSwitchGone) {
    throw new Error('accessories (phone lights included) must start off, be re-applied on rebuild, and never persist');
  }

  // Both languages, like every other label in that panel.
  for (const k of ['acc.phones', 'tip.acc.phones']) {
    const row = new RegExp(`'?${k.replace(/\./g, '\\.')}'?\\s*:\\s*\\{[^}]*\\}`).exec(overlaySrc)?.[0] ?? '';
    if (!/en:/.test(row) || !/ar:/.test(row)) throw new Error(`${k} is missing an en/ar translation`);
  }
  console.log('phone light strings carry en + ar: true | roof defaults reach', ROOF_DEFAULTS.reach);
}

// --- The stadium import panel -----------------------------------------------
// Its notes come from src/core/stadiumFit, which has no i18n, so they reach the
// user only if core emits a key and the panel looks it up. That wiring shipped
// broken once — English prose in the middle of the Arabic panel — and a
// screenshot caught it rather than a test, which is the wrong way round.
import { readFileSync as siRead } from 'node:fs';
import { buildStadium as siBuild } from '../src/core/stadiumFit';
{
  const i18n = (siRead('src/ui/i18n/strings.ts', 'utf8') + siRead('src/ui/i18n/maps.ts', 'utf8') + siRead('src/ui/i18n.ts', 'utf8'));
  const panel = siRead('src/ui/stadiumImport.ts', 'utf8');

  // Every si.* string carries both languages.
  //
  // Matched to end-of-line, NOT with [^}]*: a string containing a {placeholder}
  // has a closing brace in the middle of it, so the lazy version stops early and
  // reports six perfectly good translations as missing. That regex has now been
  // written wrong twice in this codebase; one entry per line is the invariant
  // that makes the simple match correct.
  const rows = (i18n.match(/^\s*'si\.[a-zA-Z.]+':.*$/gm) ?? []).map((r) => r.trim());
  const missing = rows.filter((r) => !/\ben:/.test(r) || !/\bar:/.test(r));
  console.log('stadium import: si.* strings', rows.length, '| missing a translation', missing.length);
  if (rows.length < 30 || missing.length) throw new Error(`stadium import strings incomplete: ${missing.join(' ')}`);

  // Every key core can emit has a string, or the panel prints the key at the user.
  const core = siRead('src/core/stadiumFit.ts', 'utf8');
  const emitted = [...core.matchAll(/'(si\.(?:note|warn)\.[a-zA-Z]+)'/g)].map((m) => m[1]);
  const unstranslated = [...new Set(emitted)].filter((k) => !i18n.includes(`'${k}'`));
  console.log('stadium import: keys core emits', new Set(emitted).size, '| without a string', unstranslated.length);
  if (unstranslated.length) throw new Error(`stadiumFit emits untranslated keys: ${unstranslated.join(', ')}`);

  // The panel must actually look them up rather than printing the English.
  const looksUp = /p\.noteKey\s*\?\s*tv\(p\.noteKey/.test(panel) && /tv\(w\.key/.test(panel);
  console.log('stadium import: panel translates notes and warnings', looksUp);
  if (!looksUp) throw new Error('stadiumImport must render noteKey/warning keys through tv()');

  // And the confidence of every field must be reachable as a label.
  const fit = siBuild({
    footprint: Array.from({ length: 24 }, (_, i) => {
      const t2 = (i / 24) * Math.PI * 2;
      return [35.9 + (Math.cos(t2) * 110) / 94000, 32 + (Math.sin(t2) * 85) / 111132] as [number, number];
    }),
    capacity: 40000,
  });
  const confs = new Set(Object.values(fit.provenance).map((p) => p.confidence));
  const unlabelled = [...confs].filter((c) => !i18n.includes(`'si.conf.${c}'`));
  console.log('stadium import: confidence levels in use', [...confs].join('/'), '| unlabelled', unlabelled.length);
  if (unlabelled.length) throw new Error(`no label for confidence: ${unlabelled.join(', ')}`);

  // The provenance must distinguish, not decorate: a footprint-only build has to
  // report at least one guess and at least one non-guess, which is the whole
  // reason the table exists.
  const hasGuess = [...confs].includes('suggested');
  const hasSolid = [...confs].some((c) => c === 'derived' || c === 'measured');
  console.log('stadium import: separates guesses from measurements', hasGuess && hasSolid);
  if (!hasGuess || !hasSolid) throw new Error('provenance is not distinguishing guesses from measurements');
}

// --- Every shipped stadium has a name in both languages ---------------------
// The status bar and the share page print tl(template.id), and tl falls back to
// what it was given — so a template with no label printed its raw id
// ("community-jewel-jeddah-62k") at the user in English as well as Arabic. Ten
// of the thirteen had none; nobody saw it while they sat on the Community tab.
{
  const { STADIUM_CATALOG: NC } = await import('../src/core/stadiumCatalog');
  // A ground rebuilt in its real blocks takes the name of the ground it is a layout of (i18n tl).
  const { baseGroundId } = await import('../src/core/realBlocks');
  const src = (siRead('src/ui/i18n/strings.ts', 'utf8') + siRead('src/ui/i18n/maps.ts', 'utf8') + siRead('src/ui/i18n.ts', 'utf8'));
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const unnamed = NC.filter((e) => {
    const key = src.match(new RegExp(`^\\s*'${esc(baseGroundId(e.id))}': '(stad\\.[a-zA-Z0-9]+)',`, 'm'))?.[1];
    return !key || !new RegExp(`^\\s*'${esc(key)}': \\{ en: [^\\n]*\\bar: '`, 'm').test(src);
  }).map((e) => e.id);
  console.log('stadium names: templates', NC.length, '| without a name in both languages', unnamed.length);
  if (unnamed.length) throw new Error(`stadiums with no translated name: ${unnamed.join(' ')}`);
}

// ---------------------------------------------------------------------------
// Floodlights, the track and the facade: the three things that make one ground
// look unlike another. Each one is checked against the rule that produced it,
// not against a screenshot, because the whole point of driving them from the
// template is that the rule is the thing being claimed.
{
  const { layOutLights, structureTop, kelvinToRgb } = await import('../src/render/simulator/lighting');
  const { buildFacade } = await import('../src/render/simulator/facade');
  const { trackFits, trackExtent } = await import('../src/render/simulator/track');
  const { STADIUM_CATALOG: LC } = await import('../src/core/stadiumCatalog');
  const { TEMPLATES: LT } = await import('../src/core/template');
  const all = [...LT, ...LC.map((s) => s.template)];

  // The angle rules. Corner towers are measured from the PITCH CENTRE and must
  // clear 25 degrees; a roof-rim array is measured from the nearest point of the
  // PITCH EDGE and must clear 20. Reading the first rule onto the second is what
  // once pushed rim lights 25 m above their own roof, so both are checked here
  // with their own reference point.
  let angleFails = 0;
  let floaters = 0;
  let wedgeFails = 0;
  for (const tpl of all) {
    const plan = layOutLights(tpl);
    if (!plan.luminaires.length) continue;
    const floor = plan.angleRef === 'centre' ? 24.9 : 19.9;
    if (plan.minAngleDeg < floor) angleFails++;
    if (plan.style === 'corner-masts') {
      // Nothing inside 15 degrees either side of the goal line.
      for (const l of plan.luminaires) {
        const deg = (Math.atan2(Math.abs(l.pos[2]), Math.abs(l.pos[0])) * 180) / Math.PI;
        if (deg < 14.9) wedgeFails++;
      }
    } else {
      // A rim luminaire is bolted to the structure. If it is metres above the
      // top of the building it is not a luminaire, it is a floating dot.
      const top = structureTop(tpl);
      if (plan.luminaires.some((l) => l.pos[1] > top + 4)) floaters++;
    }
  }
  console.log('floodlights: angle rule broken', angleFails, '| in the goal-line wedge', wedgeFails,
    '| rim lights floating above the roof', floaters, `(${all.length} templates)`);
  if (angleFails || wedgeFails || floaters) throw new Error('floodlight layout breaks its own rules');

  // A bowl too low to be lit from its roof must SAY so by falling back, not by
  // lifting the lights into the sky. Same shape as trackFits.
  const flat = { ...LT[0], tiers: [{ rows: 6, rowDepth: 0.8, rakeDeg: 20, baseElevation: 1, baseOffset: 0, seatPitch: 0.5 }], roof: { coverage: 'none' as const }, lighting: { style: 'roof-rim' as const } };
  const fell = layOutLights(flat);
  console.log('floodlights: a bowl too low for a rim array falls back to', fell.style, '|', fell.note ? 'and says why' : 'SILENTLY');
  if (fell.style !== 'corner-masts' || !fell.note) throw new Error('a rim array on a flat bowl must fall back with a reason');

  // Colour temperature: 5700 K is near-white, 4200 K is visibly warm. If these
  // come out the same, every ground is lit by the same lamp again.
  const warm = kelvinToRgb(4200);
  const cool = kelvinToRgb(5700);
  const blueDiff = (cool & 0xff) - (warm & 0xff);
  console.log('floodlights: 4200 K reads warmer than 5700 K by', blueDiff, 'of blue');
  if (blueDiff < 15) throw new Error('colour temperature is not reaching the lamp colour');

  // Every facade style has to produce geometry, and produce DIFFERENT geometry.
  // A vocabulary of eight where three are the same object is a vocabulary of six
  // with a longer menu.
  const STYLES = ['plain', 'berm', 'truss', 'concrete', 'brick', 'cladding', 'membrane', 'lattice'] as const;
  const tris = new Map<string, number>();
  for (const style of STYLES) {
    const f = buildFacade({ ...LT[0], facade: { style } }, 30, 26, false);
    let n = 0;
    f.object.traverse((o) => {
      const m = o as unknown as { geometry?: { getIndex(): { count: number } | null }; count?: number; isInstancedMesh?: boolean };
      if (!m.geometry) return;
      const idx = m.geometry.getIndex();
      n += ((idx ? idx.count : 0) / 3) * (m.isInstancedMesh ? (m.count ?? 1) : 1);
    });
    tris.set(style, Math.round(n));
    f.dispose();
  }
  const empties = [...tris].filter(([, n]) => n < 200).map(([s]) => s);
  const distinct = new Set(tris.values()).size;
  console.log('facades:', [...tris].map(([s, n]) => `${s} ${n}`).join(', '));
  console.log('facades: empty', empties.length, '| distinct geometries', distinct, 'of', STYLES.length);
  if (empties.length) throw new Error(`facade style(s) produce nothing: ${empties.join(', ')}`);
  if (distinct < STYLES.length - 1) throw new Error('facade styles are not producing distinct geometry');

  // The track has to refuse a bowl it cannot fit into. An 8-lane oval is
  // 176.9 x 92.5 m to the outside of lane 8, so a 128 x 100 m football ground
  // has no room for one and must not be allowed to claim it.
  const ext = trackExtent(8);
  const okOval = trackFits(LT[2], 8);
  const small = LC.find((s) => s.id === 'alawwal-park-26k-rb')!.template;
  const badFit = trackFits(small, 8);
  console.log(`track: 8 lanes need ${(ext.halfLength * 2).toFixed(1)} x ${(ext.halfWidth * 2).toFixed(1)} m | oval fits`, okOval, '| 25k football ground refused', !badFit);
  if (!okOval || badFit) throw new Error('trackFits is not gating on the real oval size');

  // Every template that claims a track must have room for it. A template that
  // says `track: {}` and gets nothing drawn is a lie the renderer swallows.
  const claiming = all.filter((t2) => t2.track);
  const roomless = claiming.filter((t2) => !trackFits(t2, t2.track?.lanes ?? 8));
  console.log('track: templates claiming one', claiming.length, '| without room for it', roomless.length);
  if (roomless.length) throw new Error(`template(s) claim a track that does not fit: ${roomless.map((t2) => t2.id).join(', ')}`);
}

// ---------------------------------------------------------------------------
// The recorded reveal's size budget.
//
// A clip that will not go through WhatsApp without being re-encoded is a clip
// nobody shares intact, so the recorder is sized to a byte budget rather than to
// a bitrate someone picked. Duration times bitrate IS the file, near enough, so
// this arithmetic decides the answer — and it is checked here rather than in the
// browser harness, because under software rendering the canvas barely repaints
// and every recorded clip comes out 20x smaller than it would on real hardware.
{
  const { recordingPlan, RECORD_MAX_BYTES } = await import('../src/render/simulator/recordPlan');
  const MB = 1024 * 1024;

  // Every combination the overlay's selects can produce.
  const DURATIONS = [6, 9, 12, 15];
  const FPS = [24, 30, 60];
  let over = 0;
  let worst = 0;
  for (const seconds of DURATIONS) {
    for (const fps of FPS) {
      const p = recordingPlan({ seconds, fps });
      worst = Math.max(worst, p.estimatedBytes);
      if (p.estimatedBytes > RECORD_MAX_BYTES) over++;
    }
  }
  console.log(`reveal video: budget ${(RECORD_MAX_BYTES / MB).toFixed(1)} MB | worst of ${DURATIONS.length * FPS.length} settings ${(worst / MB).toFixed(2)} MB | over budget ${over}`);
  if (over) throw new Error(`${over} recording setting(s) exceed the size budget`);

  // MP4, and specifically H.264 MP4, is what "a video" means outside a browser.
  // The order has to name the codec: isTypeSupported('video/mp4') answers true
  // in browsers that then hand back VP9 INSIDE an MP4 — a real MP4 container
  // that QuickTime and iOS still will not play, which is the same problem
  // wearing a different extension.
  const { pickRecordingFormat, describeRecording } = await import('../src/render/simulator/recordPlan');
  const only = (...supported: string[]) => (m: string): boolean => supported.includes(m);
  const everything = pickRecordingFormat(() => true);
  console.log(`reveal video: a browser that supports everything records ${everything?.mimeType}`);
  if (everything?.extension !== 'mp4' || !everything.universal) throw new Error('H.264 MP4 must be the first choice');

  const noH264 = pickRecordingFormat(only('video/mp4', 'video/webm;codecs=vp9', 'video/webm'));
  if (noH264?.mimeType !== 'video/mp4') throw new Error('a browser with MP4 but no named H.264 should still take MP4 over WebM');
  const webmOnly = pickRecordingFormat(only('video/webm;codecs=vp9', 'video/webm'));
  if (webmOnly?.extension !== 'webm') throw new Error('WebM is still the fallback');
  if (pickRecordingFormat(() => false) !== null) throw new Error('a browser that can record nothing must say so, not guess');

  // And the reply is believed over the request, because Chromium answers
  // "video/mp4" and then hands back VP9 inside it.
  const asked = { mimeType: 'video/mp4', extension: 'mp4' as const, universal: false };
  const gotVp9 = describeRecording('video/mp4;codecs=vp9', asked);
  const gotH264 = describeRecording('video/mp4;codecs=avc1.42E01E', asked);
  console.log(`reveal video: mp4+vp9 reads as universal=${gotVp9.universal}, mp4+avc1 as universal=${gotH264.universal}`);
  if (gotVp9.extension !== 'mp4' || gotVp9.universal) throw new Error('VP9 inside MP4 must not be called universal');
  if (!gotH264.universal) throw new Error('H.264 inside MP4 is the universal case');
  if (describeRecording('video/webm;codecs=vp9', asked).extension !== 'webm') throw new Error('the extension must follow the negotiated container, not the request');

  // The clip carries the crowd. A mime naming a video codec and no audio codec
  // records the picture and silently drops the sound, which is a file that
  // looks right and plays silent — and is what every Match Day clip was until
  // the audio track was added to the recorder's stream.
  const av = pickRecordingFormat(() => true, true);
  console.log(`reveal video: with an audio track, a browser that supports everything records ${av?.mimeType}`);
  if (!/mp4a/.test(av?.mimeType ?? '')) throw new Error('an audio-bearing clip must name an audio codec when the browser has one');
  if (av?.extension !== 'mp4' || !av.universal) throw new Error('audio must not change the container preference');
  const webmAv = pickRecordingFormat(only('video/webm;codecs=vp9,opus', 'video/webm'), true);
  if (!/opus/.test(webmAv?.mimeType ?? '')) throw new Error('WebM takes Opus, not AAC');
  // A browser with H.264 but no AAC records the picture rather than refusing
  // the clip or dropping to WebM over one codec.
  const noAac = pickRecordingFormat(only('video/mp4;codecs=avc1.42E01E'), true);
  if (noAac?.mimeType !== 'video/mp4;codecs=avc1.42E01E') throw new Error('a missing audio codec must fall back to video-only in the same container');
  // And the silent path is byte-for-byte what it was.
  if (pickRecordingFormat(() => true)?.mimeType !== 'video/mp4;codecs=avc1.42E01E') throw new Error('asking without audio must be unchanged');

  // The old behaviour, as a regression. A flat 8 Mbps made a 9-second clip 9 MB
  // and a 15-second one 15, whatever was in it.
  const before = (9 * 8_000_000) / 8;
  const after = recordingPlan({ seconds: 9 }).estimatedBytes;
  console.log(`reveal video: a 9s clip was ${(before / MB).toFixed(1)} MB at the old flat 8 Mbps, now ${(after / MB).toFixed(2)} MB`);
  if (after >= before) throw new Error('the budget did not make the default clip smaller');

  // Longer clip, thinner bitrate — otherwise the budget is not a budget.
  const bits = DURATIONS.map((s) => recordingPlan({ seconds: s }).bitsPerSecond);
  const monotonic = bits.every((b, i) => i === 0 || b <= bits[i - 1]);
  console.log(`reveal video: bitrate falls with length ${bits.map((b) => (b / 1e6).toFixed(2)).join(' -> ')} Mbps`);
  if (!monotonic) throw new Error('bitrate does not fall as the clip gets longer');

  // Resolution is never the thing that gives way — the user asked for a smaller
  // file at the SAME resolution. recordReveal's only resolution input is
  // `opts.height`, which comes straight from the overlay's select; the plan must
  // not have an opinion about it at all.
  const planKeys = Object.keys(recordingPlan({ seconds: 15, fps: 60 }));
  const touchesRes = planKeys.some((k) => /height|width|res|scale/i.test(k));
  console.log('reveal video: the size plan has no opinion about resolution', !touchesRes, `(${planKeys.join(', ')})`);
  if (touchesRes) throw new Error('the size budget must never reduce resolution');

  // When the per-frame budget gets thin, the frame rate steps down instead.
  const thin = recordingPlan({ seconds: 15, fps: 60 });
  const roomy = recordingPlan({ seconds: 6, fps: 60 });
  console.log(`reveal video: 60 fps kept at 6s (${roomy.fps}) and stepped down at 15s (${thin.fps})`);
  if (roomy.fps !== 60 || thin.fps !== 24) throw new Error('frame rate is not the lever that gives way');

  // And it never asks for more than it used to, however generous the budget.
  const generous = recordingPlan({ seconds: 2, maxBytes: 500 * MB });
  if (generous.bitsPerSecond > 8_000_000) throw new Error('a large budget must not exceed the old 8 Mbps ceiling');
  // Nor below the rate where the crowd turns to blocks; it reports the overshoot
  // instead of quietly shipping something unwatchable.
  const squeezed = recordingPlan({ seconds: 60, maxBytes: 1 * MB });
  console.log('reveal video: an impossible budget holds the quality floor and admits it', squeezed.bitsPerSecond === 1_200_000 && squeezed.overBudget);
  if (squeezed.bitsPerSecond !== 1_200_000 || !squeezed.overBudget) throw new Error('the quality floor or its overBudget flag is wrong');
}

// ---------------------------------------------------------------------------
// Recording in the cinematic flyover: the camera move a clip gets.
{
  const { flyover, flyoverPeriodFor, FLY_DURATION } = await import('../src/render/simulator/cameras');
  const b = { ax: 92, bz: 70, ty: 30 };
  // How far out, as a share of the bowl: the orbit is an ellipse on the
  // stadium's own footprint, so metres alone would compare a sideline with an end.
  const dist = (s: { position: number[] }) => Math.hypot(s.position[0] / b.ax, s.position[2] / b.bz);
  // Short clips keep the live pace; long ones get exactly one orbit.
  const periods = [6, 9, 15, 18, 20, 30].map((sec) => flyoverPeriodFor(sec));
  console.log(`flyover clip: pass length for 6/9/15/18/20/30 s clips = ${periods.join('/')} s`);
  if (periods.join() !== [18, 18, 18, 18, 20, 30].join()) throw new Error('a clip must never orbit faster than the live flyover, and a long one gets one full orbit');
  // A clip starts at the top of the pass: wide and high, sweeping in.
  for (const P of [FLY_DURATION, 30]) {
    const start = flyover(0, b, P), mid = flyover(P / 2, b, P), end = flyover(P, b, P);
    if (!(dist(start) > dist(mid) && start.position[1] > mid.position[1])) throw new Error(`the flyover must start wide and high and sweep in (period ${P})`);
    // One full orbit ends where it began, so a long clip loops cleanly.
    if (start.position.some((v, i) => Math.abs(v - end.position[i]) > 1e-6)) throw new Error(`one pass must end where it began (period ${P})`);
  }
  // A 9 s clip ends at its closest to the stands: the half the reveal lands in.
  const nine = flyoverPeriodFor(9);
  const closeAtEnd = dist(flyover(9, b, nine)) < dist(flyover(4.5, b, nine)) && dist(flyover(4.5, b, nine)) < dist(flyover(0, b, nine));
  console.log('flyover clip: a 9 s clip closes in all the way to its last frame', closeAtEnd);
  if (!closeAtEnd) throw new Error('a 9 s flyover clip must keep closing in');
  // Time before the pass started (a frame drawn a moment early) is still a camera, not NaN.
  if (flyover(-0.5, b, nine).position.some((v) => !Number.isFinite(v))) throw new Error('flyover before its start must not produce NaN');
}

// ---------------------------------------------------------------------------
// Community filters: what a design "is", derived rather than typed.
{
  const { COLOUR_FAMILIES, clubFilterOptions, clubId, colourSlug, designFacets, paletteColours } =
    await import('../src/core/facets');
  const { CLUBS } = await import('../src/core/clubs');

  // Two clubs sharing an id would merge silently in every filter that uses one.
  const ids = CLUBS.map((c) => clubId(c.aliases));
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  console.log(`facets: ${ids.length} clubs filterable | duplicate ids ${dupes.length}${dupes.length ? ' (' + dupes.join(', ') + ')' : ''}`);
  if (dupes.length) throw new Error(`club ids collide: ${dupes.join(', ')}`);
  if (clubFilterOptions().length !== CLUBS.length) throw new Error('not every club is offered as a filter');

  // Shade is dropped, hue is kept: somebody filtering for blue wants the dark
  // navy and the sky blue, and a manifest's 'Dark blue' is the wrong grain here.
  const shades = ['Dark blue', 'Blue', 'Light blue'].map(colourSlug);
  console.log(`facets: 'Dark blue' / 'Blue' / 'Light blue' -> ${shades.join(', ')}`);
  if (new Set(shades).size !== 1 || shades[0] !== 'blue') throw new Error('colour shades must collapse to one family');
  if (colourSlug('Chartreuse') !== null) throw new Error('an unknown family must be dropped, not guessed');

  // Index 0 is the empty seat, not a colour anyone chose. Counting it would tag
  // every design in the catalogue dark grey and make the filter useless.
  const withEmpty = paletteColours(['#262a33', '#0033a0', '#ffffff']);
  console.log(`facets: palette #262a33/#0033a0/#ffffff -> ${withEmpty.join(', ')}`);
  if (withEmpty.includes('grey')) throw new Error('the empty-seat colour must not become a filter facet');
  if (!withEmpty.includes('blue') || !withEmpty.includes('white')) throw new Error('real palette colours are missing');
  if (paletteColours(['#262a33', 'not-a-colour', '#zzzzzz']).length !== 0) throw new Error('malformed palette entries must be ignored');

  // The club comes off the title, in either language, and matching nothing is a
  // correct answer — half the clubs in the list are blue and white, so guessing
  // from the palette would be worse than saying nothing.
  const cases: [string, string | null][] = [
    ['الهلال · أسهم', 'al-hilal'],
    ['Al Ittihad stripes', 'al-ittihad'],
    ['مانشستر سيتي · حلقات', 'manchester-city'],
    ['ThaiPort FC Ultras', null],
    ['', null],
  ];
  for (const [title, want] of cases) {
    const got = designFacets({ title, palette: ['#262a33', '#0033a0'] }).clubId;
    if (got !== want) throw new Error(`club from "${title}": expected ${want}, got ${got}`);
  }
  console.log(`facets: club from title right on ${cases.length}/${cases.length} (including two that should match nothing)`);

  // An Arabic title on a design whose English title names no club still finds it.
  const ar = designFacets({ title: 'Untitled tifo', titleAr: 'النصر · نصفان', palette: ['#262a33', '#f9d616'] });
  console.log('facets: an Arabic title is read when the English one says nothing:', ar.clubId);
  if (ar.clubId !== 'al-nassr') throw new Error('titleAr is not being consulted');

  // The filter panel's own invariants, from the markup.
  const commHtml = roofRead('community.html', 'utf8');
  const oneButton = /id="filter-btn"/.test(commHtml) && !/id="tag-row"|id="club-select"|class="filter-row"/.test(commHtml);
  // The Apply button's label is the live result count. data-i18n on it would let
  // applyDom overwrite "Show 47 tifos" with "Apply" on every language switch —
  // which is exactly what it did until a screenshot caught it.
  const applyLine = /<button class="fp-apply"[^>]*>/.exec(commHtml)?.[0] ?? '';
  const applyFree = !!applyLine && !/data-i18n/.test(applyLine);
  console.log('filters: one button, no loose controls', oneButton, '| Apply label left to the live count', applyFree);
  if (!oneButton) throw new Error('the filters must stay behind one button');
  if (!applyFree) throw new Error('the Apply button must not carry data-i18n: its label is the live count');

  // Every family a chip can show must have a label in both languages, or the
  // chip row comes out half in English.
  const i18nSrc2 = (roofRead('src/ui/i18n/strings.ts', 'utf8') + roofRead('src/ui/i18n/maps.ts', 'utf8') + roofRead('src/ui/i18n.ts', 'utf8'));
  const missing = COLOUR_FAMILIES.filter((c) => !new RegExp(`'cm\\.colour\\.${c}':[^\\n]*\\bar:`).test(i18nSrc2));
  console.log(`facets: colour labels ${COLOUR_FAMILIES.length} | without Arabic ${missing.length}`);
  if (missing.length) throw new Error(`no Arabic for colour chip(s): ${missing.join(', ')}`);
}

// ---------------------------------------------------------------------------
// Crowd sound. The module needs an AudioContext, so what can be checked here is
// the part that matters anyway: that it never starts by itself.
{
  const overlaySrc2 = roofRead('src/render/simulator/overlay.ts', 'utf8');
  const atmoSrc = roofRead('src/render/simulator/atmosphere.ts', 'utf8');
  const simSrc2 = roofRead('src/render/simulator/index.ts', 'utf8');

  // On by default for everybody (Osamah, September 2026), at the levels he
  // picked, with the terrace drum off — and the browser's gesture rule still
  // respected: nothing is forced, the first press starts it.
  const onByDefault = /const base: SoundPrefs = \{\s*on: true,/.test(overlaySrc2) && /sound: p\.on/.test(overlaySrc2);
  const drumOffByDefault = /\/\/ drum, and on its own it is the loudest thing in the mix\.\s*drum: false,/.test(overlaySrc2);
  const armed = /function armSoundStart\(\)/.test(overlaySrc2) && /else armSoundStart\(\)/.test(overlaySrc2);
  // The AudioContext must still be built lazily, and resume() must never be
  // awaited unbounded: without a gesture it can stay pending for good.
  const lazyCtx = /if \(!ctx\) \{\s*\n\s*ctx = new AudioCtor\(\)/.test(atmoSrc);
  const boundedResume = /Promise\.race\(\[ctx\.resume\(\)/.test(atmoSrc);
  const refused = /soundBlocked/.test(overlaySrc2);
  // Mix and on/off are both remembered now, under a fresh key so the new
  // defaults reach everyone once.
  const saved = /localStorage\.setItem\(SOUND_KEY, JSON\.stringify\(\{([\s\S]*?)\}\s*satisfies/.exec(overlaySrc2)?.[1] ?? '';
  const onKept = /\bon:\s*state\.sound/.test(saved);
  const freshKey = /const SOUND_KEY = 'mds_sound_v2'/.test(overlaySrc2);
  /**
   * The regression that made the first sound pass necessary: getItem straight
   * into Number() is 0 when nothing is stored, and 0 passed every guard — so
   * everyone who had never dragged a slider got master volume zero.
   */
  // Comments stripped first: the docblock that explains the bug quotes the
  // exact expression it is banning, and a guard that its own explanation trips
  // is a guard nobody can keep.
  const overlayCode = overlaySrc2.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const noRawNumber = !/Number\(\s*localStorage\.getItem/.test(overlayCode);
  // The defaults are exactly the ones asked for, and none of them is zero.
  const defaults = /DEFAULT_LEVELS: SoundLevels = \{[\s\S]*?\};/.exec(atmoSrc)?.[0] ?? '';
  const asked = /master: 0\.3,\s*crowd: 0\.35,\s*sfx: 0\.2,\s*amb: 0\.25,\s*drum: 0\.25,/.test(defaults);
  const loudDefaults = defaults !== '' && !/:\s*0\s*,/.test(defaults);
  console.log('crowd sound: on by default', onByDefault, '| terrace drum off by default', drumOffByDefault,
    '| starts on the first gesture', armed, '| context built lazily', lazyCtx, '| resume never hangs', boundedResume,
    '| says so when a toggle is refused', refused, '| on/off remembered', onKept, '| fresh prefs key', freshKey,
    '| no getItem straight into Number', noRawNumber, '| defaults 30/35/20/25/25', asked, '| no level defaults to zero', loudDefaults);
  if (!onByDefault || !drumOffByDefault || !armed || !lazyCtx || !boundedResume || !refused || !onKept || !freshKey || !noRawNumber || !asked || !loudDefaults) {
    throw new Error('crowd sound must be on by default at the chosen levels, start on the first gesture, never hang, and stay audible out of the box');
  }

  // Four buses and a master, each reachable from the panel. "Louder" is several
  // different requests and one fader answered none of them.
  const buses = ['master', 'crowd', 'sfx', 'amb', 'drum'];
  const missingBus = buses.filter((b) => !new RegExp(`\\b${b}\\s*:\\s*rng\\(0, 1,`).test(overlaySrc2));
  if (missingBus.length) throw new Error(`no fader for sound bus: ${missingBus.join(', ')}`);
  // A range input sanitises against the step it has at assignment time, so a
  // fractional default with the step set afterwards silently becomes the max.
  const stepFirst = /r\.step = String\(step\);\s*\n\s*r\.value = String\(val\);/.test(overlaySrc2);
  if (!stepFirst) throw new Error('rng() must set step before value, or every fractional slider opens at 100%');
  // The effects that used to happen in silence.
  for (const [name, call] of [['confetti', 'atmosphere.confetti'], ['pyro', 'atmosphere.pyro'], ['floodlights', 'atmosphere.floodlights']] as [string, string][]) {
    if (!simSrc2.includes(call)) throw new Error(`${name} still fires without a sound`);
  }
  console.log(`crowd sound: ${buses.length} faders, and confetti/pyro/floodlights all make a noise`);

  // The sound pass of November 2026 (measured by scripts/sound-audit.mjs
  // --check; these hold the source to what it measured).
  {
    const drumSrc = roofRead('src/render/drumTrack.ts', 'utf8');
    const previewGain = Number(/export const PREVIEW_DRUM_GAIN = ([\d.]+);/.exec(drumSrc)?.[1] ?? 1);
    const fadesIn = /bedGain\.gain\.value = 0;/.test(atmoSrc) && /breathe\(true\)/.test(atmoSrc) && /first \? BED_FADE_IN : secs \/ 3/.test(atmoSrc);
    const fadesOut = /ramp\(master\.gain, 0, FADE_OUT \/ 4\)/.test(atmoSrc) && /offTimer = window\.setTimeout\(stop, FADE_OUT \* 1000 \+ 30\)/.test(atmoSrc);
    const seam = /function looped\(/.test(atmoSrc) && !/function loopSeam\(/.test(atmoSrc) && /const NOISE_SECONDS = 1[0-9];/.test(atmoSrc);
    const rain = /fadeWeatherOut\(\);/.test(atmoSrc) && /arrive\(RAIN_GAIN \* weatherStrength\)/.test(atmoSrc);
    const hands = /lp\.frequency\.value = APPLAUSE_CEILING;/.test(atmoSrc);
    const softStop = /group\.gain\.linearRampToValueAtTime\(0, t \+ 0\.025\)/.test(drumSrc);
    if (!fadesIn || !fadesOut) throw new Error('the crowd must fade in when the sound starts and fade out when it is switched off or the tab is hidden');
    if (!seam) throw new Error('the noise loops must be long and folded into their own run-on (looped), not the old 4 s loopSeam');
    if (!rain) throw new Error('rain must fade in and out, at RAIN_GAIN (under the crowd)');
    if (!hands) throw new Error('applause must keep its ceiling: without it most of it is hiss above 5 kHz');
    if (!(previewGain <= 0.35) || !softStop) throw new Error('the editor\'s drum preview must leave headroom (PREVIEW_DRUM_GAIN) and fade a ringing hit rather than cut it');
    // The audition page's candidates are for choosing between, not for shipping.
    if (/sound-auditions/.test(atmoSrc) || /sound-auditions/.test(simSrc2) || /sound-auditions/.test(drumSrc)) throw new Error('the audition options must not be imported by the site');
    console.log(`crowd sound: fades in and out, 11 s loops with a true seam, rain under the crowd, editor drum at ${previewGain}`);
  }

  // The roar is a choreography cue, not a setting: it has to land on the
  // finished tifo. A roar at the start of the reveal is a crowd cheering at
  // nothing.
  const revealAt = /\{ kind: 'reveal', start: ([\d.]+), dur: ([\d.]+)/.exec(simSrc2);
  const roarAt = /\{ kind: 'effect', start: ([\d.]+), effect: 'roar' \}/.exec(simSrc2);
  const revealEnds = revealAt ? Number(revealAt[1]) + Number(revealAt[2]) : NaN;
  console.log(`crowd sound: reveal finishes at ${revealEnds}s, the crowd roars at ${roarAt?.[1]}s`);
  if (!roarAt || !revealAt || Number(roarAt[1]) < revealEnds - 0.6 || Number(roarAt[1]) > revealEnds + 1.5) {
    throw new Error('the roar must land on the finished tifo, not during the reveal');
  }

  // Both languages, like every other label on that panel.
  for (const k of ['sound', 'soundOn', 'mute', 'crowdNoise', 'volume', 'volMaster', 'volCrowd', 'volSfx',
    'volAmb', 'volDrum', 'reactive', 'weatherSound', 'drum', 'tryApplause', 'tryHorn', 'tryChant',
    'soundBlocked', 'tip.crowdNoise', 'tip.soundOn', 'tip.volCrowd', 'tip.reactive']) {
    const row2 = new RegExp(`'?${k.replace('.', '\\.')}'?\\s*:\\s*\\{.*$`, 'm').exec(overlaySrc2)?.[0] ?? '';
    if (!/\ben:/.test(row2) || !/\bar:/.test(row2)) throw new Error(`sound string "${k}" is missing a translation`);
  }
  console.log('crowd sound: every new label carries en + ar');
}

// ---------------------------------------------------------------------------
// Adding a picture.
//
// The bug this guards against was invisible in every DOM assertion we had: the
// object was in the layer, the panel showed it, the bake was correct — and the
// canvas was empty, because the cursor ghost and the placed object shared one
// cached Pixi texture and the ghost's destroy() took the GPU source with it.
// The live proof lives in scripts/image-ux.mts, which decodes a screenshot and
// counts the picture's own colours. These are the cheap invariants behind it.
{
  const overlaySrc3 = roofRead('src/render/objectOverlay.ts', 'utf8');
  const editorSrc = roofRead('src/render/editor.ts', 'utf8');
  const ownSrc = roofRead('src/render/ownTexture.ts', 'utf8');
  const importSrc = roofRead('src/core/importImage.ts', 'utf8');
  const toolbarSrc = roofRead('src/ui/toolbar.ts', 'utf8');
  const shellSrc = roofRead('src/ui/mobileShell.ts', 'utf8');
  const i18nSrc3 = (roofRead('src/ui/i18n/strings.ts', 'utf8') + roofRead('src/ui/i18n/maps.ts', 'utf8') + roofRead('src/ui/i18n.ts', 'utf8'));

  // Texture.from() caches by resource identity, so anything that later calls
  // destroy({ textureSource: true }) must NOT use it. Texture.EMPTY is a shared
  // singleton pixi itself protects, and ownTexture is where the skipCache lives.
  const strayFrom = [overlaySrc3, editorSrc]
    .flatMap((src) => src.split('\n'))
    .filter((l) => /Texture\.from\(/.test(l) && !/skipCache|^\s*\*/.test(l));
  console.log('image: shared-texture call sites', strayFrom.length, '| ownTexture uses skipCache',
    /Texture\.from\(source, true\)/.test(ownSrc));
  if (strayFrom.length) throw new Error(`Texture.from() shares a cached texture — use ownTexture(): ${strayFrom[0].trim()}`);
  if (!/Texture\.from\(source, true\)/.test(ownSrc)) throw new Error('ownTexture must skip the cache');

  // Every WebGL device accepts 2048; plenty of phones stop at 4096, and a
  // modern camera hands you more than that on the long edge.
  const cap = Number(/IMPORT_MAX_EDGE = (\d+)/.exec(importSrc)?.[1] ?? 0);
  const capped = /decodeImportBitmap\(file\)/.test(toolbarSrc) && !/createImageBitmap\(file\), name/.test(toolbarSrc);
  console.log(`image: decode capped at ${cap}px on the long edge | the picker uses it`, capped);
  if (!(cap > 0 && cap <= 2048)) throw new Error('IMPORT_MAX_EDGE must stay at or under 2048 — the WebGL floor');
  if (!capped) throw new Error('the image picker must decode through decodeImportBitmap');

  // The cap is only free while the widest possible import still fits inside it.
  // A seat is 3.2 editor units and bake() samples one cell per 3, so the widest
  // grid the editor can ask for is sliderMax * 3.2 / 3 cells.
  const sliderMax = Number(/id="import-width"[^>]*max="(\d+)"/.exec(roofRead('index.html', 'utf8'))?.[1] ?? 0);
  const widestGrid = Math.round((sliderMax * 3.2) / 3);
  console.log(`image: widest import is ${sliderMax} seats = ${widestGrid} cells, fed from ${cap}px`);
  if (!sliderMax || widestGrid > cap) {
    throw new Error(`a ${sliderMax}-seat import wants ${widestGrid} cells but the decode caps at ${cap}px — raise IMPORT_MAX_EDGE or lower the slider`);
  }

  // Place is the only way to put a picture down on a touch screen, because
  // there is no hover and therefore no ghost to aim with. It must never be
  // disabled for a mode, only for "no file yet".
  const placeAlive = /importApply\.disabled = !pendingImport;/.test(toolbarSrc);
  console.log('image: Place stays live in every mode', placeAlive);
  if (!placeAlive) throw new Error('Place must not switch off for the click-on-canvas mode');

  // `body.m-shell .tool-bar { display:none }` hides the import row on a phone,
  // so the shell has to be told when a file has decoded — only the toolbar
  // knows — and it has to cancel the import when that sheet is dismissed.
  const announces = /tifo:import-armed/.test(toolbarSrc) && /tifo:import-done/.test(toolbarSrc);
  const listens = /tifo:import-armed/.test(shellSrc) && /proxy\('#import-cancel'\)/.test(shellSrc);
  console.log('image: the picker announces itself', announces, '| the phone shell answers', listens);
  if (!announces || !listens) throw new Error('a phone must be told when an import arms, and must cancel it on dismiss');

  // The status line is what the user reads after every step of this flow, and
  // it was the one part still hard-coded in English inside an Arabic editor.
  for (const k of ['ed.import.size', 'ed.import.reading', 'ed.import.armed', 'ed.import.failed',
    'ed.import.placed', 'ed.obj.added', 'ed.obj.shapeAdded', 'ly.msg.merged', 'ly.msg.pictureLimit',
    'mb.layers', 'mb.objOptions']) {
    const row3 = new RegExp(`'${k.replace(/\./g, '\\.')}':\\s*\\{.*$`, 'm').exec(i18nSrc3)?.[0] ?? '';
    if (!/\ben:/.test(row3) || !/\bar:/.test(row3)) throw new Error(`image-flow string "${k}" is missing a translation`);
  }
  const stillEnglish = toolbarSrc
    .split('\n')
    .filter((l) => /message\.textContent = `/.test(l) && /added|baked|image load|configure the import/.test(l));
  console.log('image: flow strings translated | hard-coded sentences left', stillEnglish.length);
  if (stillEnglish.length) throw new Error(`hard-coded status sentence: ${stillEnglish[0].trim()}`);
}

// ---------------------------------------------------------------------------
// The painting experience.
//
// Five defects the end-to-end audit (scripts/editor-audit.mts) found by
// driving the editor rather than reading it. These are the cheap invariants
// that keep each of them from coming back.
{
  const designSrc = roofRead('src/core/design.ts', 'utf8');
  const editorSrc2 = roofRead('src/render/editor.ts', 'utf8');
  const toolbarSrc2 = roofRead('src/ui/toolbar.ts', 'utf8');
  const i18nSrc4 = (roofRead('src/ui/i18n/strings.ts', 'utf8') + roofRead('src/ui/i18n/maps.ts', 'utf8') + roofRead('src/ui/i18n.ts', 'utf8'));

  // 1. The Undo button. onDirty cannot answer "can I undo yet": a brush stroke
  // flushes on every pointer event and COMMITS on pointerup, so the button's
  // last refresh happened before the stroke reached the undo stack. It sat
  // greyed out after the stroke that created something to undo, and lit up
  // during the next one — always exactly one behind.
  const historyHook = /onHistoryChange\(fn: \(\) => void\)/.test(designSrc)
    && /store\.onHistoryChange\(refreshHistory\)/.test(toolbarSrc2);
  // (commitStroke hands the step to push(), which is what announces it.)
  const firesOnCommit = /this\.push\(\{ t: 'paint', diff, objs \}\);\n\s*return diff;/.test(designSrc)
    && /private push\(entry: HistoryEntry\): void \{[\s\S]*?this\.notifyHistory\(\);\n  \}/.test(designSrc);
  console.log('painting: undo button tracks the stacks', historyHook, '| commitStroke announces it', firesOnCommit);
  if (!historyHook || !firesOnCommit) throw new Error('the Undo button must follow the undo stack, not the dirty set');

  // 2. The canvas has to follow its container. Pixi's resizeTo only listens to
  // WINDOW resize, and the Text/Image/Shape bars resize the host on their own:
  // measured at 1500x900, opening the Text bar left an 818px canvas in a 723px
  // host, so 95px of drawing surface hung out the bottom AND every click landed
  // higher than it was aimed — text placed at the visible centre came down 18
  // rows ABOVE the bowl and baked nothing.
  const watches = /new ResizeObserver\(/.test(editorSrc2) && /watchHost\(canvasHost\)/.test(editorSrc2);
  console.log('painting: the canvas follows its container', watches);
  if (!watches) throw new Error('the editor canvas must be resized by a ResizeObserver, not only by window resize');

  // 3. Nothing is baked behind anyone's back any more. Nine call sites used to
  // bake every floating object before a save or an export — the reason a
  // picture could never be moved again. Layers stay layers; the exports read
  // the flattened seats. See the "Layers" block below for the engine itself.
  const silentBakes = (toolbarSrc2.match(/bakeAll\(/g) ?? []).length + (toolbarSrc2.match(/objects\.bake\(/g) ?? []).length;
  console.log('painting: silent bakes left in the toolbar', silentBakes);
  if (silentBakes) throw new Error('an export or save must not bake the layers — they read store.cells, which is already flattened');

  // 4. The first finger of a two-finger gesture has always already painted a
  // dab. Committing it meant the two-finger-tap undo spent itself undoing the
  // accident: the toast said "Undone" and nothing the user recognised changed.
  const cancels = /cancelStroke\(\): number\[\]/.test(designSrc)
    && /const wasADab =/.test(editorSrc2) && /cancelStroke\(\)/.test(editorSrc2);
  console.log('painting: an accidental first-finger dab is rolled back, not committed', cancels);
  if (!cancels) throw new Error('a second finger must cancel a dab, not commit it');

  // 5. Everything the editor says while you paint. These were hard-coded
  // English, so an Arabic editor answered in English the moment anything
  // happened — and the palette-preset modal was English end to end.
  const stray = toolbarSrc2
    .split('\n')
    .filter((l) => /message\.textContent = [`']/.test(l) && !/i18nT\(|tv\(|= ''/.test(l));
  const dialogs = toolbarSrc2
    .split('\n')
    .filter((l) => /^\s*(title|message|placeholder|confirmLabel|cancelLabel|defaultValue|hint|label):\s*['`]/.test(l));
  console.log(`painting: hard-coded status sentences ${stray.length} | hard-coded dialog copy ${dialogs.length}`);
  if (stray.length) throw new Error(`hard-coded status sentence: ${stray[0].trim()}`);
  if (dialogs.length) throw new Error(`hard-coded dialog copy: ${dialogs[0].trim()}`);
  for (const k of ['ed.msg.legibleOk', 'ed.msg.legibleThin', 'ed.msg.patternApplied', 'ed.msg.signedOut',
    'ed.dlg.applyPalette', 'ed.dlg.remap', 'ed.dlg.namePalette', 'ed.dlg.addCaption']) {
    const row4 = new RegExp(`'${k.replace(/\./g, '\\.')}':\\s*\\{.*$`, 'm').exec(i18nSrc4)?.[0] ?? '';
    if (!/\ben:/.test(row4) || !/\bar:/.test(row4)) throw new Error(`editor string "${k}" is missing a translation`);
  }
  // A pattern's NAME has no string-table entry; its id does, and the id is also
  // what the <option> labels use, so the menu and the message cannot drift.
  if (/tl\(preset\.name\)/.test(toolbarSrc2)) throw new Error('translate the pattern by id, not by name');
  console.log('painting: every status sentence and dialog carries en + ar');
}

// ---------------------------------------------------------------------------
// Banners
// ---------------------------------------------------------------------------
//
// Everything a banner asserts about the physical world is arithmetic, and
// arithmetic can be checked without a browser. These gates hold the numbers the
// Banner view PRINTS — the seam count, the weight, the legible cap height —
// against the rules they came from, in the same posture `verify-stadiumfit`
// takes with the estimator: a stale figure is worse than no figure, because it
// is the number the panel hedges by.
//
// The GEOMETRY is not here. It has its own test — `npm run sweep:banner` —
// which enumerates every slot on every ground for both kinds and checks eight
// properties of each. That is the difference between this round and the four
// before it: the space a banner can be in is finite now, so it is proved
// rather than sampled.
{
  const {
    BANNER_KINDS, BLOCK_KINDS, KIND_PROFILE, PANEL_MAX_M, KG_PER_CARRIER,
    applyKind, bannerFacts, newBanner, normalise, revealEase, occludesCrowd,
    estimateSize, physicalRevealMs, TYPICAL_BLOCK_M, BANNER_PRESETS, presetOf, isGhost,
  } = await import('../src/core/banner');

  // 1. A reveal runs from nothing to done. An easing that starts above zero
  // shows the banner already up; one that does not finish at one leaves it
  // forever short.
  {
    for (const mode of ['unroll', 'hoist', 'cut'] as const) {
      if (Math.abs(revealEase(mode, 0)) > 1e-6) throw new Error(`reveal "${mode}" does not start at 0`);
      if (Math.abs(revealEase(mode, 1) - 1) > 1e-6) throw new Error(`reveal "${mode}" does not finish at 1`);
      for (let k = 0; k <= 20; k++) {
        const e = revealEase(mode, k / 20);
        // A banner may overshoot its rig — that is weight on a rope — but not
        // by a quarter of its own length.
        if (e < -0.25 || e > 1.25) throw new Error(`reveal "${mode}" leaves the sheet at ${e.toFixed(2)}`);
      }
    }
    console.log('banners: every reveal runs 0 -> 1 and stays in range');
  }

  // 2. Seams. The hardest constraint in tifo design, and the one the app has
  // to show: fabric comes in 3 m panels.
  {
    const d = newBanner('stand');
    const f = bannerFacts(d, { widthM: 2.9, heightM: 1.5 });
    if (f.seamsM.length !== 0) throw new Error('a banner inside one panel has no seams');
    const g = bannerFacts(d, { widthM: 70, heightM: 35 });
    if (g.seamsM.length !== Math.ceil(70 / PANEL_MAX_M) - 1) throw new Error(`70 m of fabric is ${g.seamsM.length} seams`);
    console.log('banners: seam count follows the 3 m panel, from 2.9 m to 70 m');
  }

  // 3. Weight, against a published flag: 70 x 120 m at 90 g/m² is 756 kg.
  {
    const d = { ...newBanner('stand'), fabricGsm: 90 };
    const f = bannerFacts(d, { widthM: 120, heightM: 70 });
    if (Math.abs(f.weightKg - 756) > 20) throw new Error(`a 70x120 m flag weighs ${f.weightKg.toFixed(0)} kg, not 756`);
    if (f.carriers !== Math.ceil(f.weightKg / KG_PER_CARRIER)) throw new Error('carriers must follow the mass');
    console.log('banners: weight matches the published 70x120 m / 760 kg flag');
  }

  // 4. Legibility. A letter has to subtend enough angle to read from the far
  // side of the ground, which is 1/200 of the viewing distance as a floor.
  {
    const f = bannerFacts(newBanner('stand'), { widthM: 37, heightM: 18 }, 100);
    // 1:40, not signage's 1:120: a tifo is glanced at for two minutes across
    // a moving crowd, and the letters have to survive a broadcast crop.
    if (Math.abs(f.headlineCapM - 2.5) > 0.2) throw new Error(`100 m asks for ${f.headlineCapM.toFixed(2)} m of cap height, not 2.5`);
    console.log('banners: 100 m of viewing distance asks for 2.5 m of headline');
  }

  // 5. Two kinds, both profiled, and the occlusion split between them. A sheet
  // over the terracing hides the mosaic under it; one flown in the air does
  // not, and the panel says so before anyone spends a choreo on it.
  {
    if (BANNER_KINDS.length !== 3) throw new Error(`there should be three banner kinds, not ${BANNER_KINDS.length}`);
    if (BLOCK_KINDS.includes('sign')) throw new Error('a sign is not placed on a run of blocks');
    for (const k of BANNER_KINDS) {
      if (!KIND_PROFILE[k]) throw new Error(`banner kind "${k}" has no profile`);
    }
    if (!occludesCrowd(newBanner('stand'))) throw new Error('a stand banner lies on the seats; that is what it IS');
    if (occludesCrowd(newBanner('hanging'))) throw new Error('a hanging banner is in the air — it must not hide the mosaic');
    if (occludesCrowd(newBanner('sign'))) throw new Error('a sign hides the people holding it, not the mosaic');
    console.log('banners: two kinds, and the occlusion split holds');
  }

  // 5b. The presets are real places on a real stand, and each one is distinct.
  //
  // A preset that resolves to the same sheet as the one above it is a menu
  // entry that does nothing, which is exactly the complaint the span picker
  // earned. These are checked against a built bowl rather than against their
  // own numbers.
  {
    const { generateSeatMap } = await import('../src/core/seatmap');
    const { STADIUM_CATALOG } = await import('../src/core/stadiumCatalog');
    const { buildStandFrame } = await import('../src/render/simulator/standFrame');
    const { resolveSlot } = await import('../src/render/simulator/bannerSlot');
    const frame = buildStandFrame(generateSeatMap(STADIUM_CATALOG[0].template), 1);
    const seen: string[] = [];
    for (const b of BANNER_PRESETS) {
      const doc = { ...newBanner('stand'), aspect: b.aspect, slot: { ...newBanner('stand').slot, blockSpan: b.blockSpan } };
      if (presetOf(doc) !== b.id) throw new Error(`preset "${b.id}" does not recognise itself`);
      const r = resolveSlot(doc, frame);
      const key = `${r.size.widthM.toFixed(0)}x${r.size.heightM.toFixed(0)}`;
      if (seen.includes(key)) throw new Error(`preset "${b.id}" draws the same ${key} m sheet as another`);
      seen.push(key);
      if (!(r.size.widthM > 1) || !(r.size.heightM > 1)) throw new Error(`preset "${b.id}" is not a banner`);
    }
    // And the shape slider can sit between them, which is what "custom" means.
    if (presetOf({ ...newBanner('stand'), aspect: 0.77 }) !== null) {
      throw new Error('a shape between the presets must read as custom');
    }
    console.log(`banners: ${BANNER_PRESETS.length} presets, each a different sheet on a real stand`);
  }

  // 6. Changing type re-rigs the banner but keeps a shape the user chose.
  {
    const a = applyKind(newBanner('stand'), 'hanging');
    if (a.reveal !== KIND_PROFILE.hanging.reveal) throw new Error('a type change must bring its own reveal');
    const custom = { ...newBanner('stand'), aspect: 0.31 };
    const moved = applyKind(custom, 'hanging');
    if (Math.abs(moved.aspect - 0.31) > 1e-9) throw new Error('a shape the user chose must survive a type change');
    if (moved.slot.stand !== custom.slot.stand) throw new Error('a type change must not move the banner to another stand');
    console.log('banners: a type change re-rigs without discarding a chosen shape');

    // And a DEFAULT shape survives too. The two types started at different
    // aspects, so switching a fresh two-block banner to hanging turned it
    // from 2:1 into 5:3 and dropped the Size menu to "Custom" — on a banner
    // nobody had touched.
    const fresh = applyKind(newBanner('stand'), 'hanging');
    if (Math.abs(fresh.aspect - newBanner('stand').aspect) > 1e-9) throw new Error('a type change must not re-proportion the sheet under the art');
    if (presetOf(fresh) !== presetOf(newBanner('stand'))) throw new Error('a type change must not move the Size menu off its preset');
    // "Already up" means the same for both types, and is kept.
    const cut = applyKind({ ...newBanner('stand'), reveal: 'cut' }, 'hanging');
    if (cut.reveal !== 'cut') throw new Error('"already up" must survive a type change');
    console.log('banners: a type change keeps the shape and an "already up" reveal');
  }

  // 6b. A type only offers the reveal it can perform.
  //
  // The geometry has one motion per type, and picking the other type's motion
  // changed nothing but the easing: "Haul up on ropes" on a stand banner still
  // unrolled. So the menu, and anything stored, only carries real ones.
  {
    const { KIND_REVEALS, revealFor } = await import('../src/core/banner');
    if (KIND_REVEALS.stand.includes('hoist')) throw new Error('a stand banner cannot be hauled up ropes');
    if (KIND_REVEALS.hanging.includes('unroll')) throw new Error('a hanging banner does not unroll down the terracing');
    for (const k of BANNER_KINDS) {
      if (!KIND_REVEALS[k].includes('cut')) throw new Error(`a ${k} banner can always be already up`);
      if (!KIND_REVEALS[k].includes(KIND_PROFILE[k].reveal)) throw new Error(`a ${k} banner must offer its own reveal`);
    }
    if (revealFor('stand', 'hoist') !== 'unroll') throw new Error('a stored hoist on a stand banner must come back as its unroll');
    const stored = normalise({ ...newBanner('hanging'), reveal: 'unroll' } as Parameters<typeof normalise>[0]);
    if (stored.reveal !== 'hoist') throw new Error('a stored unroll on a hanging banner must come back as its hoist');
    console.log('banners: each type offers only the reveals it can perform');
  }

  // 6b. Signs: a message held upright by a row of fans, sized in metres.
  {
    const B = await import('../src/core/banner');
    const { generateSeatMap } = await import('../src/core/seatmap');
    const { DEFAULT_TEMPLATE } = await import('../src/core/template');
    const { buildSpanFrame } = await import('../src/render/simulator/standFrame');
    const S = await import('../src/render/simulator/bannerSlot');
    const sign = B.newBanner('sign');
    if (sign.kind !== 'sign' || sign.reveal !== 'raise') throw new Error('a new sign is a sign, raised by the crowd');
    if (sign.netBacked || sign.weightBar) throw new Error('a sign has no net and no bar: the hands are its rig');
    const p0 = B.signPlaceOf(sign.slot);
    if (p0.row !== 0 || p0.at !== -1 || p0.lengthM !== 12) throw new Error(`a new sign is 12 m, at the front, in the middle: ${JSON.stringify(p0)}`);
    const est = B.estimateSize(sign);
    if (Math.abs(est.widthM - 12) > 1e-6 || Math.abs(est.heightM - 1.2) > 1e-6) throw new Error(`a new sign is 12 x 1.2 m, not ${est.widthM} x ${est.heightM}`);
    // A forty-metre sign is fifty times longer than it is tall, and survives it.
    const long = B.normalise({ ...sign, aspect: 1 / 40, slot: { ...sign.slot, lengthM: 40 } });
    if (Math.abs(B.signHeightM(long) - 1) > 1e-6) throw new Error(`a 40 m sign came back ${B.signHeightM(long).toFixed(2)} m tall`);
    const junk = B.normalise({ ...sign, slot: { stand: 1, stands: 2, blockFrom: 3, blockSpan: 4, tier: -1, row: 999, at: -7, lengthM: -5 } });
    if (junk.slot.stands !== 1 || junk.slot.tier !== 0 || junk.slot.row !== 199 || junk.slot.at !== -1 || junk.slot.lengthM !== 1) {
      throw new Error(`a stored sign must come back in one stand, a real tier, a row and a length: ${JSON.stringify(junk.slot)}`);
    }
    if (B.isGhost({ ...sign, items: [] })) throw new Error('no sign was ever made that nobody asked for');
    // Into a sign and back out: the type's own shape and place, both ways.
    const asSign = B.applyKind(B.newBanner('stand'), 'sign');
    if (Math.abs(asSign.aspect - 0.1) > 1e-6 || B.signPlaceOf(asSign.slot).lengthM !== 12) throw new Error('a banner made a sign takes a sign\'s shape and length');
    const back = B.applyKind(sign, 'stand');
    if (back.aspect !== B.KIND_PROFILE.stand.aspect || back.slot.blockSpan !== B.KIND_PROFILE.stand.blockSpan || back.slot.row !== undefined) {
      throw new Error('a sign made a banner goes back to a banner\'s shape and blocks');
    }
    // Facts: no seams across it, a holder every step and a half, or cable ties.
    const f = B.bannerFacts(sign, est);
    if (f.panels !== 1 || f.seamsM.length) throw new Error('a sign is one bolt of fabric end to end');
    if (f.carriers !== 9) throw new Error(`a 12 m sign is held by 9 people, not ${f.carriers}`);
    if (!f.notes.some((n) => n.key === 'signHeld')) throw new Error('the panel says who holds it');
    if (!f.notes.some((n) => n.key === 'signReads' || n.key === 'signShort')) throw new Error('the panel says how far its letters read');
    const tied = B.bannerFacts({ ...sign, slot: { ...sign.slot, row: -1 } }, est);
    if (tied.carriers !== 2 || !tied.notes.some((n) => n.key === 'signTied')) throw new Error('a sign on the fence is tied on, not held');
    // The lift: quick, and done.
    let prev = -1;
    for (let k = 0; k <= 20; k++) {
      const v = B.revealEase('raise', k / 20);
      if (v < prev - 1e-9) throw new Error('raising a sign never goes back down');
      prev = v;
    }
    if (Math.abs(B.revealEase('raise', 1) - 1) > 1e-9) throw new Error('a raised sign ends up');
    for (const L of [4, 40]) {
      const ms = B.physicalRevealMs('raise', { widthM: L, heightM: 1.2 });
      if (ms < 1000 || ms > 4000) throw new Error(`lifting a ${L} m sign takes a second or three, not ${ms} ms`);
    }
    // The words fit the sheet, whatever its shape.
    for (const [a, r] of [[0.1, 20], [0.1, 2], [0.025, 30], [0.5, 4]]) {
      const box = B.fitMessage(a, r);
      if (box.w > 0.94 + 1e-9 || box.h > a + 1e-9 || Math.abs(box.cy - a / 2) > 1e-9 || Math.abs(box.w / box.h - r) > 1e-6) {
        throw new Error(`a message does not fit a ${a} sheet at ${r}:1 — ${JSON.stringify(box)}`);
      }
    }
    // On a real ground: its own length, places between every block, the
    // tier's rows, and never off its stand.
    const map = generateSeatMap(DEFAULT_TEMPLATE);
    const frame = buildSpanFrame(map, 1, 1);
    if (S.signPlaces(frame) !== 2 * frame.blocks.length - 1) throw new Error('a sign goes in front of every block and every aisle');
    if (S.signRows(frame, 0) !== DEFAULT_TEMPLATE.tiers[0].rows || S.signRows(frame, 1) !== DEFAULT_TEMPLATE.tiers[1].rows) {
      throw new Error(`the rows a sign can be held in are the tier's rows: ${S.signRows(frame, 0)}, ${S.signRows(frame, 1)}`);
    }
    const r12 = S.resolveSlot(sign, frame);
    if (Math.abs(r12.size.widthM - 12) > 0.1) throw new Error(`a 12 m sign came out ${r12.size.widthM.toFixed(2)} m`);
    const endish = S.resolveSlot({ ...long, slot: { ...long.slot, at: 0 } }, frame);
    if (endish.u0 < -1e-9 || Math.abs(endish.size.widthM - 40) > 0.2) throw new Error('a 40 m sign at the end of a stand slides back onto it, at its full length');
    const d = { ...sign, slot: { ...sign.slot, tier: 5, row: 99 } };
    S.settleSlot(d, frame);
    if (d.slot.tier !== frame.tiers.length - 1 || d.slot.row !== S.signRows(frame, d.slot.tier) - 1) {
      throw new Error(`a sign settles into a tier and a row the stand has: ${JSON.stringify(d.slot)}`);
    }
    // A balcony only where there is one. On the dome the tiers run straight on
    // into each other, so there is nothing to tie a sheet to above the first.
    if (!S.signFenceOk(frame, 0) || (frame.tiers.length > 1 && !S.signFenceOk(frame, 1))) {
      throw new Error('the default ground has a fence at the front and a balcony above it');
    }
    const { templateById } = await import('../src/core/stadiumCatalog');
    const dome = buildSpanFrame(generateSeatMap(templateById('community-cauldron-dome-62k')!), 0, 1);
    if (S.signFenceOk(dome, 1)) throw new Error('the dome has no balcony between its first two tiers');
    const onDome = { ...sign, slot: { ...sign.slot, tier: 1, row: -1 } };
    S.settleSlot(onDome, dome);
    if (onDome.slot.row !== 0) throw new Error(`a sign tied to a balcony that is not there goes to the front row: row ${onDome.slot.row}`);
    // And a tall one on a short balcony is not squashed to fit it.
    const steep = buildSpanFrame(generateSeatMap(templateById('community-steep-cauldron-55k')!), 0, 1);
    const tall = { ...sign, aspect: 2 / 12, slot: { ...sign.slot, tier: 1, row: -1 } };
    const rt = S.resolveSlot(tall, steep);
    const ht = S.signHold(steep, rt, -1, (rt.u0 + rt.u1) / 2);
    if (Math.abs(ht.topY - ht.bottomY - 2) > 1e-3) throw new Error(`a 2 m sign on a short balcony came out ${(ht.topY - ht.bottomY).toFixed(2)} m`);
    // Under an overhang the back rows cannot hold a sheet up: the wide oval's
    // upper tier juts out over the last few rows of its lower one.
    const wide = buildSpanFrame(generateSeatMap(templateById('community-wide-oval-72k')!), 0, 1);
    const allRows = S.signRows(wide, 0);
    const fits = S.signUsableRows(wide, 0, 1.2);
    if (!(fits < allRows && fits >= allRows - 4)) throw new Error(`the wide oval's overhung back rows are not offered: ${fits} of ${allRows}`);
    if (S.signUsableRows(frame, 0, 2) !== S.signRows(frame, 0)) throw new Error('every row of an open tier can hold a sign');
    const under = { ...sign, slot: { ...sign.slot, tier: 0, row: allRows - 1 } };
    S.settleSlot(under, wide);
    if (under.slot.row !== fits - 1) throw new Error(`a sign asked for under the overhang is held in the last row that takes it: row ${under.slot.row}`);
    console.log('signs: sized in metres, held in a row or tied on, and they fit the stand they are on');
  }

  // 7. Anything stored is filled in and clamped on the way back.
  {
    const junk = {
      id: 'x', name: 'n', kind: 'nonsense', aspect: 99, material: 'nope', fabricGsm: -5,
      items: [{ kind: 'text', text: 'hi' }], slot: { stand: 9, blockFrom: -4, blockSpan: 0, tier: 77 },
      reveal: 'teleport', revealMs: -1, wind: 5,
    } as unknown as Parameters<typeof normalise>[0];
    const n = normalise(junk);
    if (!BANNER_KINDS.includes(n.kind)) throw new Error('an unknown kind must come back as a real one');
    if (n.aspect > 6 || n.aspect < 0.05) throw new Error('aspect must be clamped to something a banner can be');
    if (n.slot.stand < 0 || n.slot.stand > 3) throw new Error('a banner must be on one of the four stands');
    if (n.slot.blockSpan < 1) throw new Error('a banner covers at least one block');
    if (n.wind < 0 || n.wind > 1) throw new Error('wind is a fraction');
    console.log('banners: a stored banner is filled in and clamped on the way back');

    // A new banner is cloth. It used to start see-through, and a see-through
    // sheet with nothing on it draws nothing: people made a banner, looked for
    // it on the stand and found nothing there.
    if (newBanner('stand').bg === null) throw new Error('a new banner must start as fabric, not as nothing');
    // But a STORED see-through banner stays see-through. Turning those into
    // cloth put a white sheet on the North stand of every tifo that had ever
    // opened the Banner view, because that view used to make one by itself.
    const empty = normalise({ ...newBanner('stand'), bg: null } as Parameters<typeof normalise>[0]);
    if (empty.bg !== null) throw new Error('a stored see-through banner must come back see-through, not as cloth');
    const art = normalise({
      ...newBanner('stand'), bg: null,
      items: [{ id: 's1', kind: 'stroke', color: '#fff', width: 0.01, pts: [0, 0, 1, 1] }],
    } as Parameters<typeof normalise>[0]);
    if (art.bg !== null) throw new Error('a see-through banner WITH art is a real choice and must be kept');
    const noted = bannerFacts({ ...newBanner('stand'), bg: null }, { widthM: 30, heightM: 15 });
    if (!noted.notes.some((x) => x.key === 'empty')) throw new Error('an empty see-through banner must say there is nothing to see');
    console.log('banners: a new banner is cloth, and an invisible one says so');
  }

  // 8. The reveal duration is a physical time, not a constant.
  //
  // A twenty-metre sheet hauled up on ropes at half a metre a second takes
  // forty seconds, and a rolled cover paid out over a block takes a few. The
  // first version of this gave everything 4.2 seconds, which is why the very
  // first thing Osamah said about a reveal was that it was too fast.
  {
    const small = physicalRevealMs('unroll', { widthM: 10, heightM: 5 });
    const big = physicalRevealMs('unroll', { widthM: 80, heightM: 40 });
    if (!(big > small * 2)) throw new Error(`a 40 m drop (${big} ms) must take far longer than a 5 m one (${small} ms)`);
    const d = newBanner('stand');
    const s = estimateSize(d);
    if (Math.abs(s.widthM - KIND_PROFILE.stand.blockSpan * TYPICAL_BLOCK_M) > 1e-6) {
      throw new Error('a new banner is as wide as the blocks its profile covers');
    }
    console.log('banners: a reveal takes the time the physical thing takes');

    // And it follows the banner until someone sets their own. A duration
    // fixed at creation went stale as soon as the size changed, and the panel
    // then reported the user as having chosen something slower than reality.
    const { revealSeconds } = await import('../src/core/banner');
    const auto = newBanner('stand');
    if (!auto.revealAuto) throw new Error('a new banner takes as long as the real one');
    const a1 = revealSeconds(auto, { widthM: 18, heightM: 9 });
    const a2 = revealSeconds(auto, { widthM: 74, heightM: 37 });
    if (!(a2 > a1)) throw new Error(`the real time must follow the size (${a1.toFixed(1)} s vs ${a2.toFixed(1)} s)`);
    const manual = { ...auto, revealAuto: false, revealMs: 20000 };
    if (Math.abs(revealSeconds(manual, { widthM: 74, heightM: 37 }) - 20) > 1e-6) throw new Error('a chosen length is the length');
    if (revealSeconds({ ...auto, reveal: 'cut' }, { widthM: 74, heightM: 37 }) !== 0) throw new Error('a banner that is already up has no reveal to run');
    console.log('banners: the reveal length follows the size until one is chosen, and "already up" has none');
  }

  // 9. The slot model, on real grounds.
  //
  // The whole space is swept by `npm run sweep:banner`; what is checked here
  // is the CONTRACT the rest of the app leans on — that a slot resolves to
  // something inside the stand, that the size comes out of the blocks rather
  // than out of a text field, and that the enumeration the panel's pickers
  // are built from agrees with the resolver.
  {
    const { generateSeatMap } = await import('../src/core/seatmap');
    const { STADIUM_CATALOG } = await import('../src/core/stadiumCatalog');
    const { buildStandFrame } = await import('../src/render/simulator/standFrame');
    const { resolveSlot, slotsOf, slotCount } = await import('../src/render/simulator/bannerSlot');

    for (const entry of STADIUM_CATALOG.slice(0, 4)) {
      const map = generateSeatMap(entry.template);
      const id = entry.template.id;
      for (const stand of [0, 1, 2, 3] as const) {
        const frame = buildStandFrame(map, stand);
        if (!frame.ok) continue;

        // The blocks are real places, in order, and none of them is a corner
        // curl: a stand's ends are where its parameterisation is worst, and a
        // four-metre doubled-back fragment is not somewhere a banner goes.
        let prev = -1;
        for (const b of frame.blocks) {
          if (b.u0 < prev - 1e-9) throw new Error(`${id}/${stand}: blocks are out of order`);
          if (b.u1 <= b.u0) throw new Error(`${id}/${stand}: a block with no width`);
          if (b.widthM < 6) throw new Error(`${id}/${stand}: a ${b.widthM.toFixed(1)} m block is a corner curl, not a place`);
          prev = b.u1;
        }

        const slots = slotsOf(frame, stand);
        if (slots.length !== slotCount(frame)) {
          throw new Error(`${id}/${stand}: ${slots.length} slots enumerated, ${slotCount(frame)} counted`);
        }

        for (const kind of BLOCK_KINDS) {
          for (const slot of slots) {
            const res = resolveSlot({ ...newBanner(kind), slot }, frame);
            if (!(res.size.widthM > 0) || !(res.size.heightM > 0)) {
              throw new Error(`${id}/${stand}/${kind}: a slot with no size`);
            }
            if (res.u0 < -1e-9 || res.u1 > 1 + 1e-9 || res.u1 <= res.u0) {
              throw new Error(`${id}/${stand}/${kind}: a banner off the end of its stand`);
            }
            if (res.vBottom < res.v0 - 1e-6 || res.vBottom > res.v1 + 1e-6) {
              throw new Error(`${id}/${stand}/${kind}: the bottom edge is outside the band it belongs to`);
            }
            if (res.size.heightM > res.maxHeightM + 1e-6) {
              throw new Error(`${id}/${stand}/${kind}: ${res.size.heightM.toFixed(1)} m of sheet in a ${res.maxHeightM.toFixed(1)} m slot`);
            }
            // The size follows the blocks. This is the answer to "I can pick
            // any size in the editor and it breaks in Match Day": there is no
            // size to pick any more.
            if (res.size.widthM > res.maxWidthM + 1e-6) {
              throw new Error(`${id}/${stand}/${kind}: a banner wider than the blocks it covers`);
            }
          }
        }

        // The artwork's shape drives the depth, and a slot that cannot take it
        // scales both together rather than squashing one.
        const tall = resolveSlot({ ...newBanner('stand'), aspect: 6 }, frame);
        if (Math.abs(tall.size.heightM / tall.size.widthM - 6) > 0.01 && !tall.heightLimited) {
          throw new Error(`${id}/${stand}: a 6:1 design came out at ${(tall.size.heightM / tall.size.widthM).toFixed(2)}:1`);
        }
        if (tall.heightLimited && Math.abs(tall.size.heightM / tall.size.widthM - 6) > 0.01) {
          throw new Error(`${id}/${stand}: a cut banner must keep its proportions`);
        }
      }
    }
    console.log('banners: every slot on four grounds resolves inside its stand, at a size the blocks decide');
  }

  // 9b. The shape a slot imposes, and the tiers a stand allows.
  //
  // A hanging banner between two tiers fills the gap, so its proportions are
  // the band's. It used to keep the artwork's, and a 5:3 design was squashed
  // onto an 11:1 strip in the bowl — letters to a smear. And a flown banner
  // on a tier too thin to hang in was shown as "Whole stand" by the picker
  // while the bowl drew a strip half a metre deep.
  {
    const { generateSeatMap } = await import('../src/core/seatmap');
    const { STADIUM_CATALOG } = await import('../src/core/stadiumCatalog');
    const { buildStandFrame } = await import('../src/render/simulator/standFrame');
    const { resolveSlot, settleSlot, slotAspectFor, hangableTiers } = await import('../src/render/simulator/bannerSlot');
    const { aspectOf, BannerStore } = await import('../src/core/banner');
    let fascias = 0;
    let thin = 0;
    for (const entry of STADIUM_CATALOG) {
      const map = generateSeatMap(entry.template);
      const frame = buildStandFrame(map, 1);
      if (!frame.ok || frame.tiers.length < 2) continue;
      const ok = hangableTiers(frame);
      for (let tier = 1; tier < frame.tiers.length; tier++) {
        const doc = { ...newBanner('hanging'), slot: { ...newBanner('hanging').slot, stand: 1 as const, tier } };
        if (!ok.includes(tier)) {
          // Too thin to hang in: the tier goes, the whole stand is used.
          settleSlot(doc, frame);
          if (doc.slot.tier !== -1) throw new Error(`${entry.template.id}: a flown banner kept a tier with no gap to hang in`);
          thin++;
          continue;
        }
        const r = resolveSlot(doc, frame);
        const want = r.size.heightM / r.size.widthM;
        const got = slotAspectFor(doc, frame);
        if (got === null || Math.abs(got - want) > 1e-6) throw new Error(`${entry.template.id}: the gap's shape is ${want.toFixed(3)}, not ${got}`);
        settleSlot(doc, frame);
        if (Math.abs(aspectOf(doc) - want) > 1e-3) throw new Error(`${entry.template.id}: the sheet does not take the gap's shape`);
        if (Math.abs(doc.aspect - newBanner('hanging').aspect) > 1e-9) throw new Error('the gap must not overwrite the artwork\'s own shape');
        // Out of the gap, and the user's shape is back untouched.
        doc.slot = { ...doc.slot, tier: -1 };
        settleSlot(doc, frame);
        if (doc.slotAspect !== null || Math.abs(aspectOf(doc) - doc.aspect) > 1e-9) throw new Error('leaving the gap must give the artwork its shape back');
        fascias++;
      }
      // A stand banner is never shaped by its slot.
      const onFace = { ...newBanner('stand'), slot: { ...newBanner('stand').slot, stand: 1 as const, tier: 1 } };
      if (slotAspectFor(onFace, frame) !== null) throw new Error('a stand banner takes its shape from its artwork');
    }
    if (fascias === 0) throw new Error('no fascia gap anywhere in the catalogue — the check is not reaching one');

    // Through the store, which is where every panel's edits go.
    const map = generateSeatMap(STADIUM_CATALOG[0].template);
    const frame = buildStandFrame(map, 1);
    const store = new BannerStore();
    store.setSlotRules((d) => settleSlot(d, frame));
    store.add(newBanner('hanging'));
    const tier = hangableTiers(frame).find((i) => i >= 1);
    if (tier !== undefined) {
      store.begin();
      store.patchSlot({ tier });
      store.commit();
      if (store.active?.slotAspect === null) throw new Error('moving into a gap through the store must shape the sheet');
      store.undo();
      if (store.active?.slotAspect !== null) throw new Error('undoing the move must undo the shape with it');
    }
    console.log(`banners: ${fascias} fascia gaps shape their sheet, ${thin} too-thin tiers fall back to the whole stand`);
  }

  // 9b-ii. A ground of four separate straight stands (Al-Zawraa). A banner
  // there was sized on blocks that did not exist (two slivers at the ends of
  // a 100 m stand, or forty a metre and a half wide), an end stand's frame
  // was the end plus the tails of both side stands, and every gate box and
  // the tunnel portal came up through the sheet. The stand is its own seats,
  // its blocks are the 43-seat fields between its stairways, and the surface
  // goes over whatever stands in it.
  {
    const { generateSeatMap } = await import('../src/core/seatmap');
    const { templateById } = await import('../src/core/stadiumCatalog');
    const { buildSpanFrame } = await import('../src/render/simulator/standFrame');
    const { resolveSlot, slotsOf } = await import('../src/render/simulator/bannerSlot');
    const { buildSurface, SURF_VERTS, SURF_COLS, SURF_ROWS } = await import('../src/render/simulator/bannerSurface');
    const map = generateSeatMap(templateById('al-zawraa-15k')!);
    const mesh = new Float32Array(SURF_VERTS * 3);
    let laid = 0;
    const want = [5, 7, 5, 7];
    for (const stand of [0, 1, 2, 3] as const) {
      const f = buildSpanFrame(map, stand, 1);
      if (f.blocks.length !== want[stand]) throw new Error(`al-zawraa/${stand}: ${f.blocks.length} blocks, the stand has ${want[stand]}`);
      const inner = f.blocks.slice(1, -1);
      for (const b of inner) if (Math.abs(b.widthM - 43 * 0.3615) > 0.4) throw new Error(`al-zawraa/${stand}: a ${b.widthM.toFixed(1)} m block, 43 seats are 15.5 m`);
      // The stand's own seats only: an end is 15 rows on a 3.4 m wall, one tier.
      if (stand % 2 === 0 && (f.tiers.length !== 1 || f.tiers[0].rows !== 15 || Math.abs(f.minY - 3.4) > 0.01)) {
        throw new Error(`al-zawraa/${stand}: the end stand's frame holds seats that are not its own`);
      }
      // Its two ends are its two ends, not a piece of the next stand.
      const a = f.pointAt(0, 0);
      const z = f.pointAt(1, 0);
      const len = Math.hypot(z.x - a.x, z.z - a.z);
      const real = stand % 2 === 0 ? 70.8 : 103.4;
      if (Math.abs(len - real) > 2.5) throw new Error(`al-zawraa/${stand}: ${len.toFixed(1)} m end to end, the stand is ${real} m`);
      // Over every box standing in it. The sheet itself, as it is drawn, in
      // every place it can be put and with nobody under it: each of its
      // faces, sampled across, against each box's top.
      for (const slot of slotsOf(f, stand)) {
        for (const aspect of [0.5, 0.15]) {
          const doc = { ...newBanner('stand'), slot, aspect };
          buildSurface(doc, resolveSlot(doc, f), { frame: f, crowdFill: 0, wind: 0, progress: 1 }, 0, mesh);
          laid++;
          for (let j = 0; j < SURF_ROWS - 1; j++) {
            for (let i = 0; i < SURF_COLS - 1; i++) {
              const k = [(j * SURF_COLS + i) * 3, (j * SURF_COLS + i + 1) * 3, ((j + 1) * SURF_COLS + i) * 3, ((j + 1) * SURF_COLS + i + 1) * 3];
              for (let q = 0; q < 9; q++) {
                const fa = (q % 3) / 2;
                const fb = Math.floor(q / 3) / 2;
                const w = [(1 - fa) * (1 - fb), fa * (1 - fb), (1 - fa) * fb, fa * fb];
                let x = 0;
                let y = 0;
                let z = 0;
                for (let c = 0; c < 4; c++) { x += mesh[k[c]] * w[c]; y += mesh[k[c] + 1] * w[c]; z += mesh[k[c] + 2] * w[c]; }
                for (const box of map.proud ?? []) {
                  if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1 || y >= box.top) continue;
                  throw new Error(`al-zawraa/${stand}: a banner over blocks ${slot.blockFrom}+${slot.blockSpan} is ${(box.top - y).toFixed(2)} m inside the box at (${box.x0.toFixed(1)}, ${box.z0.toFixed(1)})`);
                }
              }
            }
          }
        }
      }
    }
    if (!map.proud || map.proud.length < 20) throw new Error('al-zawraa: the gate boxes and the portal are not on the seat map');
    // And a ground whose seating runs round its corners is cut in quarters, as ever.
    const bowl = generateSeatMap(ROOF_CATALOG[0].template);
    if (bowl.proud) throw new Error('a ground without straight buildings carries no boxes');
    console.log(`banners: Al-Zawraa has its real blocks (5, 7, 5, 7), each stand its own seats, and ${laid} sheets clear every gate box and the portal`);
  }

  // 9b-iii. What a flown banner hangs from. Its ropes were tied to a height
  // guessed from the top row (nine metres over it), which on most grounds is
  // above the roof: ropes through the ceiling at Al-Zawraa, or ending in the
  // air. They are tied to the roof's leading edge as it is drawn, the sheet's
  // top stays under that edge, and a corner with no roof behind it (or with
  // seats in the rope's way) stands on a pole.
  {
    const { generateSeatMap } = await import('../src/core/seatmap');
    const { templateById } = await import('../src/core/stadiumCatalog');
    const { buildSpanFrame } = await import('../src/render/simulator/standFrame');
    const { resolveSlot, slotsOf, hangCeilingY, HANG_UNDER_ROOF_M } = await import('../src/render/simulator/bannerSlot');
    const { buildSurface, SURF_VERTS, SURF_COLS } = await import('../src/render/simulator/bannerSurface');
    const { ROOF_DEFAULTS } = await import('../src/render/simulator/roof');
    const { roofEdgePoints } = await import('../src/core/roofEdge');

    // Al-Zawraa: four flat roofs, their leading edges at 12.8 m (16 m over the main stand).
    const zt = templateById('al-zawraa-15k')!;
    const zmap = generateSeatMap(zt);
    const zEdge = [12.8, 12.8, 12.8, 16.0];
    const mesh = new Float32Array(SURF_VERTS * 3);
    let hung = 0;
    let zRopes = 0;
    let zPoles = 0;
    for (const stand of [0, 1, 2, 3] as const) {
      const f = buildSpanFrame(zmap, stand, 1);
      if (f.roofEdgeY === null || Math.abs(f.roofEdgeY - zEdge[stand]) > 0.01) throw new Error(`al-zawraa/${stand}: roof edge at ${f.roofEdgeY}, it is at ${zEdge[stand]}`);
      for (const slot of slotsOf(f, stand)) {
        for (const aspect of [0.2, 0.6, 1.5]) {
          const doc = { ...newBanner('hanging'), slot, aspect };
          const res = resolveSlot(doc, f);
          buildSurface(doc, res, { frame: f, crowdFill: 0, wind: 0, progress: 1 }, 0, mesh);
          hung++;
          let top = -Infinity;
          for (let k = 1; k < mesh.length; k += 3) if (mesh[k] > top) top = mesh[k];
          if (top > zEdge[stand] - HANG_UNDER_ROOF_M + 0.01) throw new Error(`al-zawraa/${stand}: a flown banner's top is at ${top.toFixed(2)} m, the roof's edge at ${zEdge[stand]}`);
          // Both top corners are tied to the edge, a few metres behind them.
          for (const c of [0, SURF_COLS - 1]) {
            const x = mesh[c * 3];
            const y = mesh[c * 3 + 1];
            const z = mesh[c * 3 + 2];
            const tie = f.roofTie(c === 0 ? res.u0 : res.u1, x, z, y);
            // A corner lower than the gate box behind it cannot be roped over
            // the box, and stands on a pole. Above the boxes, every corner is tied.
            if (!tie && y < 6) { zPoles++; continue; }
            if (!tie) throw new Error(`al-zawraa/${stand}: a flown banner's corner at ${y.toFixed(1)} m has no roof to be tied to`);
            zRopes++;
            // Straight behind it: the roof's edge is 1 to 5 m back from the front of each stand.
            if (Math.abs(tie.y - zEdge[stand]) > 0.01 || Math.hypot(tie.x - x, tie.z - z) > 7.5) throw new Error(`al-zawraa/${stand}: a rope is tied at (${tie.x.toFixed(1)}, ${tie.y.toFixed(1)}, ${tie.z.toFixed(1)}), not on the roof edge over its corner`);
          }
        }
      }
    }

    if (zRopes < zPoles * 4) throw new Error(`al-zawraa: ${zPoles} corners on poles and only ${zRopes} on ropes, under four roofs`);

    // The slab roof every bowl has: the edge is where roof.ts draws it.
    const bt = ROOF_CATALOG[0].template;
    const bmap = generateSeatMap(bt);
    const top = bt.tiers[bt.tiers.length - 1];
    const cfg = { ...ROOF_DEFAULTS, ...(bt.roof ?? {}) };
    const last = Math.max(1, top.rows - 1);
    const rake = Math.tan((top.rakeDeg * Math.PI) / 180);
    const slabY = top.baseElevation + (last + 0.5) * top.rowDepth * rake + cfg.rise - cfg.slope - cfg.thickness;
    const bf = buildSpanFrame(bmap, 1, 1);
    if (bf.roofEdgeY === null || Math.abs(bf.roofEdgeY - slabY) > 0.01) throw new Error(`the bowl's roof edge is at ${bf.roofEdgeY}, the slab's underside at ${slabY.toFixed(2)}`);
    if (Math.abs(hangCeilingY(bf) - (slabY - HANG_UNDER_ROOF_M)) > 0.01) throw new Error('a flown banner in the bowl is not held under its roof');

    // Every ground: a rope goes up to its tie and over the seats, a stand
    // without a roof has no ties at all, and one with a roof has its edge
    // above its own front row.
    let ropes = 0;
    let poles = 0;
    let open = 0;
    for (const s of ROOF_CATALOG) {
      const map = generateSeatMap(s.template);
      if (!roofEdgePoints(s.template).length !== !map.roofEdge) throw new Error(`${s.template.id}: the seat map and the roofs disagree`);
      for (const stand of [0, 1, 2, 3] as const) {
        const f = buildSpanFrame(map, stand, 1);
        if (!f.ok) continue;
        if (f.roofEdgeY === null) open++;
        else if (f.roofEdgeY < f.minY + 4) throw new Error(`${s.template.id}/${stand}: a roof edge at ${f.roofEdgeY.toFixed(1)} m over a front row at ${f.minY.toFixed(1)}`);
        if (!map.roofEdge && f.roofTie(0.5) !== null) throw new Error(`${s.template.id}/${stand}: a rope tied to a roof that is not there`);
        const ceil = hangCeilingY(f);
        for (const u of [0.05, 0.3, 0.5, 0.7, 0.95]) {
          const p = f.pointAt(u, 0);
          for (const y of [ceil, Math.min(ceil, 5)]) {
            const x = p.x + p.ox * 0.9;
            const z = p.z + p.oz * 0.9;
            const tie = f.roofTie(u, x, z, y);
            if (!tie) { poles++; continue; }
            ropes++;
            if (tie.y < y + 0.5) throw new Error(`${s.template.id}/${stand}: a rope from ${y.toFixed(1)} m is tied at ${tie.y.toFixed(1)} m`);
            // Over the seats, measured on the stand itself rather than asked of the rule that chose the tie.
            const back = (qx: number, qz: number): number => -((qx - p.x) * p.ox + (qz - p.z) * p.oz);
            const d1 = back(tie.x, tie.z);
            const d0 = back(x, z);
            for (let j = 0; j <= 60 && d1 > d0 + 0.5; j++) {
              const q = f.pointAt(u, j / 60);
              const d = back(q.x, q.z);
              if (d <= d0 || d >= d1) continue;
              const ropeY = y + ((tie.y - y) * (d - d0)) / (d1 - d0);
              if (ropeY < q.y + 0.3) throw new Error(`${s.template.id}/${stand}: a rope passes ${(q.y - ropeY).toFixed(1)} m under the seats ${d.toFixed(0)} m back`);
            }
          }
        }
      }
    }
    if (ropes < 2000 || open < 30) throw new Error(`flown banners: ${ropes} ropes and ${open} open stands across the grounds, far fewer than there are`);
    console.log(`banners: flown from the roof's own edge (${hung} at Al-Zawraa under 12.8 and 16 m), ${ropes} ropes on ${ROOF_CATALOG.length} grounds clear the seats, ${poles} corners and ${open} open stands on poles`);
  }

  // 9c. Everything on a banner can be picked up, copied, reordered and taken
  // off again — none of which the Banner view could do: the only way to be rid
  // of a word in the wrong place was to clear the whole banner.
  {
    const { BannerStore } = await import('../src/core/banner');
    const store = new BannerStore();
    store.add(newBanner('stand'));
    store.begin();
    store.addItem({ id: 't1', kind: 'text', text: 'ULTRAS', fontId: 'x', arcDeg: 0, color: '#fff', cx: 0.5, cy: 0.25, w: 0.4, h: 0.1, rot: 0 });
    store.addItem({ id: 'h1', kind: 'shape', shape: 'star', color: '#fff', cx: 0.2, cy: 0.2, w: 0.1, h: 0.1, rot: 0 });
    store.commit();
    const copy = store.duplicateItem('t1');
    const items = store.active!.items;
    if (!copy || items.length !== 3) throw new Error('duplicate must add one item');
    const c = items.find((i) => i.id === copy)!;
    if (c.kind !== 'text' || c.text !== 'ULTRAS' || !(c.cx > 0.5)) throw new Error('a duplicate is a copy, laid beside the original');
    if (store.selectedItemId_ !== copy) throw new Error('the copy is what is selected afterwards');
    store.reorderItem(copy, 'back');
    if (store.active!.items[0].id !== copy) throw new Error('send to back puts it first in the list');
    store.removeItem(copy);
    if (store.active!.items.some((i) => i.id === copy)) throw new Error('delete takes it off the banner');
    store.undo();
    if (!store.active!.items.some((i) => i.id === copy)) throw new Error('and undo puts it back');
    console.log('banners: an item can be duplicated, reordered, deleted and restored');

    // A tifo starts with no banner, and one made is the user's to undo.
    const fresh = new BannerStore();
    if (fresh.count !== 0) throw new Error('a tifo starts with no banner');
    fresh.add(newBanner('stand'));
    if (!fresh.canUndo) throw new Error('making a banner is an edit, and Undo takes it back');
    fresh.undo();
    if (fresh.count !== 0) throw new Error('undo should take back the banner that was made');
    console.log('banners: a tifo starts with none, and making one can be undone');

    // The banner nobody made does not come back. The Banner view used to make
    // one, see-through and empty, the first time it opened, and it was saved
    // with the tifo; it is recognisable exactly and dropped on the way in.
    // Anything anybody changed about it — its stand, its fabric, a stroke —
    // makes it theirs, and it stays.
    const ghostOf = (kind: 'stand' | 'hanging') => ({ ...newBanner(kind, 'Banner 1'), bg: null });
    if (!isGhost(normalise(ghostOf('stand'))) || !isGhost(normalise(ghostOf('hanging')))) {
      throw new Error('an untouched, empty, see-through banner of either type is the one nobody made');
    }
    if (isGhost(newBanner('stand'))) throw new Error('a new banner is cloth, so it is somebody\'s');
    const kept = [
      { ...ghostOf('stand'), slot: { ...ghostOf('stand').slot, stand: 3 as const } },
      { ...ghostOf('stand'), bg: '#1c5fd9' },
      { ...ghostOf('stand'), items: [{ id: 's1', kind: 'stroke', color: '#fff', width: 0.01, pts: [0, 0, 1, 1] }] },
      { ...ghostOf('stand'), wind: 0.6 },
      { ...ghostOf('hanging'), slot: { ...ghostOf('hanging').slot, blockSpan: 3 } },
    ];
    const loaded = new BannerStore();
    loaded.loadJSON({ v: 1, banners: [ghostOf('stand'), ...kept, ghostOf('hanging')] } as unknown as Parameters<InstanceType<typeof BannerStore>['loadJSON']>[0]);
    if (loaded.count !== kept.length) throw new Error(`the two ghosts should be dropped and the rest kept: ${loaded.count} of ${kept.length}`);
    if (loaded.list().some((b) => b.slot.stand === 3 && b.bg !== null)) throw new Error('a see-through banner somebody moved stays see-through');
    console.log('banners: a banner nobody made does not come back, and one somebody changed does');
  }

  // 10. Every banner string carries both languages. The two original phone bug
  // reports were both written in Arabic; an English-only sentence in this view
  // is the same failure in a new place.
  {
    // A window after the key, not a braces match: a sentence with a named
    // placeholder ("Banner {n}") closes a brace inside its own value, and the
    // obvious `\{([^}]*)\}` stops there and declares the Arabic missing.
    const { readFileSync: bnRead } = await import('node:fs');
    const i18nBn = (bnRead('src/ui/i18n/strings.ts', 'utf8') + bnRead('src/ui/i18n/maps.ts', 'utf8') + bnRead('src/ui/i18n.ts', 'utf8'));
    const keys = [...i18nBn.matchAll(/^\s*'((?:bn|ed\.view)\.[\w.]+)':/gm)];
    if (keys.length < 40) throw new Error(`only ${keys.length} banner strings found — the scan is not finding the table`);
    for (const m of keys) {
      const body = i18nBn.slice(m.index ?? 0, (m.index ?? 0) + 420);
      if (!/\ben:/.test(body) || !/\bar:/.test(body)) throw new Error(`banner string "${m[1]}" is missing a translation`);
    }
    // Every note the facts function can emit has to have a sentence.
    for (const note of ['seams', 'carry', 'mesh', 'wind', 'net', 'occludes', 'fire']) {
      if (!i18nBn.includes(`'bn.note.${note}'`)) throw new Error(`the note "${note}" has no sentence`);
    }
    console.log(`banners: ${keys.length} strings, all with en + ar`);
  }
}

// --- Match Day accessories: flags, flares, smoke, strobes, paper, phones ------
// A user asked for "flags, flares, pyro, smoke bombs, strobe lights" each at a
// level of their choosing. What a level promises is checked here, on every
// ground in the catalogue: Off is nothing, every step up ADDS fans (never
// reshuffles the ones already holding one), everything stays in the stand that
// was asked for, and a front line is actually at the front.
{
  const acc = await import('../src/core/accessories');
  const { STADIUM_CATALOG: ACC_CATALOG } = await import('../src/core/stadiumCatalog');
  const { readFileSync: accRead } = await import('node:fs');
  const tAcc = performance.now();
  let grounds = 0, checks = 0;
  for (const s of ACC_CATALOG) {
    const m = generateSeatMap(s.template);
    const stands = acc.indexStands(m);
    grounds++;
    // The index covers every seat exactly once, and across/depth are 0..1.
    const total = stands.reduce((n, st) => n + st.idx.length, 0);
    if (total !== m.count) throw new Error(`${s.id}: accessory stand index covers ${total} of ${m.count} seats`);
    for (const st of stands) {
      for (let k = 0; k < st.idx.length; k++) {
        if (!(st.across[k] >= 0 && st.across[k] <= 1 && st.depth[k] >= 0 && st.depth[k] <= 1)) {
          throw new Error(`${s.id}: a seat's place in its stand is outside 0..1`);
        }
      }
    }
    for (let sIdx = 0; sIdx < 4; sIdx++) {
      const st = stands[sIdx];
      const where = (['east', 'north', 'west', 'south'] as const)[sIdx];
      // A ground with no stand on this side (Al-Hazem has nothing opposite
      // its main stand, Al-Majma'ah nothing behind the goals) has nobody to
      // hold anything there — and must not invent anybody.
      if (!st.idx.length) {
        for (const kind of acc.ACCESSORY_KINDS) if (acc.planHolders(stands, kind, 4, where).length) throw new Error(`${s.id}: ${kind} found holders in an empty ${where} stand`);
        continue;
      }
      for (const kind of acc.ACCESSORY_KINDS) {
        let prev: number[] = [];
        if (acc.planHolders(stands, kind, 0, where).length) throw new Error(`${s.id}: ${kind} at Off still has holders`);
        for (let lv = 1; lv <= 4; lv++) {
          const got = acc.planHolders(stands, kind, lv as 1 | 2 | 3 | 4, where);
          checks++;
          if (!got.length) throw new Error(`${s.id} ${where}: ${kind} level ${lv} holds nothing`);
          // More each level — unless the level below already filled a small stand.
          if (got.length <= prev.length && prev.length < st.idx.length) throw new Error(`${s.id} ${where}: ${kind} level ${lv} (${got.length}) is not more than level ${lv - 1} (${prev.length})`);
          const set = new Set(got);
          if (set.size !== got.length) throw new Error(`${s.id} ${where}: ${kind} level ${lv} gives one seat two`);
          for (const i of prev) if (!set.has(i)) throw new Error(`${s.id} ${where}: ${kind} level ${lv} dropped a fan level ${lv - 1} had — levels must nest`);
          for (const i of got) if (acc.standOfSeatU(m.uv[i * 2]) !== sIdx) throw new Error(`${s.id}: ${kind} put a holder outside the ${where} stand`);
          prev = got;
        }
      }
      // A flare line is ON the front; a full stand reaches the back.
      const depthOf = new Map<number, number>();
      for (let k = 0; k < st.idx.length; k++) depthOf.set(st.idx[k], st.depth[k]);
      const line = acc.planStand(st, 'flares', 2);
      const lineDepth = line.reduce((a, i) => a + (depthOf.get(i) ?? 1), 0) / line.length;
      const full = acc.planStand(st, 'flares', 4);
      const fullBack = Math.max(...full.map((i) => depthOf.get(i) ?? 0));
      if (lineDepth > 0.14) throw new Error(`${s.id}: a Medium flare line sits ${lineDepth.toFixed(2)} of the way back — not at the front`);
      if (fullBack < 0.75) throw new Error(`${s.id}: Full flares only reach ${fullBack.toFixed(2)} of the way back`);
      // The quality budget trims, and never empties a level.
      const lo = acc.planStand(st, 'flares', 4, acc.ACCESSORY_BUDGET.low).length;
      const hi = acc.planStand(st, 'flares', 4, acc.ACCESSORY_BUDGET.high).length;
      if (!(lo > 0 && lo < hi)) throw new Error(`${s.id}: the low-tier budget does not trim Full flares (${lo} vs ${hi})`);
      if (!acc.planStand(st, 'smoke', 1, acc.ACCESSORY_BUDGET.low).length) throw new Error(`${s.id}: Light smoke is empty on the low tier`);
    }
    // Same inputs, same seats: a quality rebuild must not move anyone.
    const a1 = acc.planHolders(stands, 'flags', 3, 'all').join(',');
    const a2 = acc.planHolders(acc.indexStands(m), 'flags', 3, 'all').join(',');
    if (a1 !== a2) throw new Error(`${s.id}: accessory planning is not deterministic`);
  }
  const accMs = performance.now() - tAcc;
  console.log(`accessories: ${grounds} grounds x 4 stands x 6 kinds x 4 levels = ${checks} plans, all nested, all in their stand (${accMs.toFixed(0)} ms)`);

  // Where: the pairs are the right pairs, and the whole ground is all four.
  const eq = (a: number[], b: number[]): boolean => a.slice().sort().join() === b.slice().sort().join();
  if (!eq(acc.standsFor('all'), [0, 1, 2, 3]) || !eq(acc.standsFor('north-south'), [1, 3]) || !eq(acc.standsFor('east-west'), [0, 2]) ||
    !eq(acc.standsFor('north'), [1]) || !eq(acc.standsFor('east'), [0])) throw new Error('standsFor maps a choice to the wrong stands');

  // Levels and presets.
  if (acc.clampLevel(9) !== 4 || acc.clampLevel(-3) !== 0 || acc.clampLevel('x') !== 0 || acc.clampLevel(2.4) !== 2 || acc.clampLevel(NaN) !== 0) {
    throw new Error('clampLevel lets a bad level through');
  }
  const sum = (lv: Record<string, number>): number => Object.values(lv).reduce((a, b) => a + b, 0);
  const P = acc.ACCESSORY_PRESETS;
  if (sum(P.off) !== 0) throw new Error('the Off preset leaves something on');
  if (!(sum(P.terrace) < sum(P.ultras) && sum(P.ultras) < sum(P.inferno))) throw new Error('presets do not rise Terrace < Ultras < Inferno');
  for (const p of acc.PRESET_ORDER) for (const k of acc.ACCESSORY_KINDS) {
    const v = P[p][k];
    if (!(Number.isInteger(v) && v >= 0 && v <= 4)) throw new Error(`preset ${p} sets ${k} to ${v}`);
  }
  // Loudness: silent when nothing burns, louder with more, never past 1.
  if (acc.pyroLoudness(acc.noAccessories()) !== 0) throw new Error('pyro bed is not silent with everything off');
  if (!(acc.pyroLoudness(P.terrace) < acc.pyroLoudness(P.ultras) && acc.pyroLoudness(P.ultras) < acc.pyroLoudness(P.inferno)) || acc.pyroLoudness(P.inferno) > 1) {
    throw new Error('pyro loudness does not follow the levels');
  }
  if (acc.pyroLoudness({ ...acc.noAccessories(), flags: 4, paper: 4, phones: 4 }) !== 0) throw new Error('silent accessories make the pyro bed sound');

  // Colours: real hex, every choice drawable, club colours skip "empty seat".
  for (const [id, hex] of [...Object.entries(acc.FLARE_COLOURS), ...Object.entries(acc.SMOKE_COLOURS)]) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`colour ${id} is not a hex colour`);
  }
  for (const c of acc.FLARE_COLOUR_IDS) if (c !== 'club' && !acc.FLARE_COLOURS[c]) throw new Error(`flare colour ${c} has no value`);
  for (const c of acc.SMOKE_COLOUR_IDS) if (c !== 'club' && !acc.SMOKE_COLOURS[c]) throw new Error(`smoke colour ${c} has no value`);
  const club = acc.clubColours(['#000000', '#c8102e', '#ffffff']);
  if (club.join() !== '#c8102e,#ffffff') throw new Error('club colours include the empty-seat colour');
  if (acc.clubColours(['#000000']).length < 2) throw new Error('an empty palette leaves the club with no colours');

  // Every label the section shows, in both languages — and one for every
  // choice the tables offer, so a new colour cannot ship as a raw key.
  const ov = accRead('src/render/simulator/overlay.ts', 'utf8');
  const want = [
    'accTitle', 'accWhere', 'accQuick', 'flareColour', 'smokeColour', 'accBursts', 'confettiCannon', 'fireJets', 'accSafety', 'hAccessories',
    'tip.acc.where', 'tip.flareColour', 'tip.smokeColour',
    ...acc.ACCESSORY_KINDS.flatMap((k) => ['acc.' + k, 'tip.acc.' + k]),
    ...acc.LEVEL_KEYS,
    ...acc.ACCESSORY_WHERE.map((w) => 'where.' + w),
    ...acc.PRESET_ORDER.flatMap((p) => ['preset.' + p, 'tip.preset.' + p]),
    ...[...new Set([...acc.FLARE_COLOUR_IDS, ...acc.SMOKE_COLOUR_IDS])].map((c) => 'col.' + c),
    'cue.flares-on', 'cue.strobes-on', 'cue.flags-on', 'cue.accessories-off', 'cue.smoke-on',
  ];
  for (const k of want) {
    const i = ov.indexOf(`'${k}': {`) >= 0 ? ov.indexOf(`'${k}': {`) : ov.indexOf(`  ${k}: {`);
    if (i < 0) throw new Error(`accessories: no string for "${k}"`);
    const body = ov.slice(i, i + 400);
    if (!/\ben:/.test(body) || !/\bar:/.test(body)) throw new Error(`accessories: "${k}" is missing en or ar`);
  }
  // The cues the builder offers are the ones the simulator acts on.
  const simSrcA = accRead('src/render/simulator/index.ts', 'utf8');
  for (const cue of ['flares-on', 'flares-off', 'strobes-on', 'strobes-off', 'flags-on', 'flags-off', 'accessories-off', 'smoke-on', 'smoke-off']) {
    if (!simSrcA.includes(`e === '${cue}'`)) throw new Error(`the ${cue} cue does nothing in the simulator`);
  }
  for (const cue of ['flares-on', 'strobes-on', 'flags-on', 'accessories-off']) {
    if (!new RegExp(`\\[[^\\]]*'${cue}'[^\\]]*\\]\\) opt\\(cueKind`).test(ov)) throw new Error(`the ${cue} cue is not offered in the sequence builder`);
  }
  // Lighting them makes a noise; burning them keeps making one.
  for (const call of ['atmosphere.flareIgnite', 'atmosphere.smokePot', 'atmosphere.setPyroBed']) {
    if (!simSrcA.includes(call)) throw new Error(`accessories: ${call} is never called`);
  }
  console.log(`accessories: ${want.length} strings in en + ar, 9 cues wired, ignite / smoke / burn sounds wired`);
}

// ---------------------------------------------------------------------------
// The rebuilt Jewel of Jeddah and venue details (September 2026)
// ---------------------------------------------------------------------------
// Vehicle lanes remove real seats, so the Jewel became a NEW template
// (jewel-jeddah-60k) and the old one lives on as a legacy ground. Every other
// seat map must be byte-for-byte what it was: saved designs index into them.
{
  const { createHash } = await import('node:crypto');
  const { readFileSync: vdRead } = await import('node:fs');
  const cat = await import('../src/core/stadiumCatalog');
  const vd = await import('../src/core/venueDetails');
  const fp = (m: ReturnType<typeof generateSeatMap>): string => {
    const h = createHash('sha1');
    // Not pos3, the 3D positions: they come from Math.cos and Math.sin in
    // 32-bit floats, and Node 24 (the server and CI) puts 29 grounds' seats a
    // last bit (at most 0.06 micrometres) away from where Node 22 does. Seat
    // order, the 2D layout, tiers, rows, sections and neighbours are the same
    // on both, and those are what a saved design depends on. The values below
    // were re-taken on 25 Oct 2026 after checking that every ground still
    // matched its earlier value, 3D positions included, on Node 22.
    for (const a of [m.xy, m.uv, m.tierOf, m.rowOf, m.sectionOf, m.neighbors, m.mirrorOf]) h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    return `${m.count}:${h.digest('hex').slice(0, 16)}`;
  };
  // Frozen before the change. A new entry here is fine; a changed one is a
  // moved seat under somebody's saved design. The values are the same on
  // Node 22 and Node 24, so a seat map that depends on the JavaScript engine
  // (Buraidah's sections did, until blocks.cornerStation settled its
  // diagonal samples) fails here on one of them.
  const FROZEN: Record<string, string> = {
    'generic-bowl-60k': '60832:487bad6c16a969cb',
    'single-kop-40k': '39700:0025fc1e92764257',
    'grand-oval-76k': '75984:22f862fc3594a8dc',
    'community-grand-national-80k': '90990:fb2747211c2f1b9a',
    'community-steep-cauldron-55k': '60834:d4b7d435af23b14e',
    'community-compact-wall-30k': '38756:cc2d18d32151fec9',
    'community-desert-arena-68k': '74008:1d03d8982d89640f',
    'community-roaring-terraces-48k': '48044:e9d631dd1c64b4bf',
    'community-cauldron-dome-62k': '78648:cb3dcb6dae0577c3',
    'community-wide-oval-72k': '91284:0e8bf17dcf57eaf2',
    'community-jewel-jeddah-62k': '61572:f77806a97c01d93f',
    'community-alawwal-park-25k': '24652:a4183dee47a6bec6',
    'community-kingdom-arena-28k': '26052:3d22cd1f1559ac54',
    // Live since the push of 27 September 2026: designs are being saved on it.
    'jewel-jeddah-60k': '59718:50b0cea14dc0c248',
    // Frozen at its first release (October 2026). If it has to change before
    // that is pushed, re-take this; after, it is a new id like the Jewel.
    'kingdom-arena-26k': '26580:e71728bc7a04c0bd',
    // The Saudi league's grounds, October 2026. Frozen at first release, like
    // Kingdom Arena: re-take these only before that push.
    'alawwal-park-26k': '26142:27cba1d5092da76a',
    'shg-arena-14k': '13636:4bef9fff14fe8e69',
    'ego-stadium-13k': '12740:4218e07c5a1b8188',
    'alfateh-stadium-12k': '11836:a17f5c8a1f012ac1',
    'pmbf-stadium-22k': '21920:079ac466d35eee21',
    'alfaisal-stadium-27k': '26606:8b7564c37851cc7d',
    // Rebuilt in its real blocks, October 2026 (the one above is now legacy).
    'alfaisal-jeddah-27k': '26873:4f052e0b1e5c33df',
    'buraidah-stadium-25k': '24316:a2b7bc9e79cc6004',
    'abha-stadium-20k': '16430:5fbd7ab5bb8b9ebc',
    'tabuk-stadium-12k': '11992:e5a325db67659ebf',
    'alhazem-stadium-8k': '6191:6c4dc88819450f4a',
    'majmaah-stadium-7k': '6838:f4013859482e6076',
    'pfbf-stadium-22k': '22768:1b6d45e9646b93e7',
    // The Saudi grounds in their real blocks, October 2026 (core/realBlocksSaudi.ts).
    'jewel-jeddah-60k-rb': '59732:3787d93ec146ef78',
    'alawwal-park-26k-rb': '26118:b7e27645294cbb1b',
    'kingdom-arena-26k-rb': '22318:537ec19d0aa9fadd',
    'pmbf-stadium-22k-rb': '21341:c0fd0aebc46448e7',
    'pfbf-stadium-22k-rb': '22948:ed42dfd1f667d5f2',
    'buraidah-stadium-25k-rb': '28496:93ccb52eb8ee6ac9',
    'shg-arena-14k-rb': '13786:29521ada116662a4',
    'ego-stadium-13k-rb': '10256:cc542945de2efbd3',
    // Its two corners on the main stand's side opened (the screen review, October 2026).
    'alfateh-stadium-12k-rb': '11014:0fd9694e513cb73f',
    'abha-stadium-20k-rb': '16160:099c533691666b17',
    'tabuk-stadium-12k-rb': '14774:d1b727bf407f175d',
    'alhazem-stadium-8k-rb': '4753:aee953c5ef14b5fc',
    'majmaah-stadium-7k-rb': '6604:c76c9773d53b556c',
    // Aramco Stadium and the Hail stadium, December 2026. Frozen at first
    // release: re-take these only before that push.
    'aramco-stadium-47k': '44005:9e82fb9200f1bf1f',
    'hail-stadium-12k': '9599:e842f2e94c94341c',
    // The Premier League's grounds, October 2026. Frozen at first release:
    // re-take these only before that push.
    'anfield-61k': '60814:b2236a3bdb3a6ce4',
    'old-trafford-74k': '74798:93027e638cd123d9',
    'etihad-61k': '61854:78fb17367bdd16b8',
    'emirates-60k': '61444:3ffdf30bae8945cc',
    'tottenham-62k': '62486:1ca492fd11a3e9f7',
    'stamford-bridge-40k': '40114:7f20eb0a9f2991d2',
    'craven-cottage-29k': '27848:b56a94971b21f946',
    'selhurst-park-25k': '25382:bc3ff7857910d53f',
    'brentford-17k': '17084:d6a95316b2ddb83b',
    'amex-32k': '32654:bd0b9c2955423274',
    'vitality-11k': '11388:978eb9ccaef1eb7b',
    'villa-park-37k': '36548:b1ddffbf7e9ede47',
    'st-james-park-52k': '53182:1b8c07b7bf7316f3',
    'stadium-of-light-48k': '48909:fff0def55836fc7d',
    'elland-road-37k': '37152:361bd5c967f46ef4',
    'city-ground-31k': '30692:f7a3301726b1ed96',
    'cbs-arena-32k': '32808:363aa34f6396a0bd',
    'mkm-25k': '24952:ac18d3f81cb358fc',
    'portman-road-30k': '30390:77b1a1f582f1965b',
    'hill-dickinson-52k': '52028:57222530364ef48a',
    // LaLiga (2026-27)
    'mendizorrotza-20k': '19988:4ac4952a7a1e07d8',
    'san-mames-53k': '53380:ba39447d2029fcb0',
    'metropolitano-71k': '70168:35bcbdf782128efe',
    'camp-nou-63k': '62224:20f3a7fba67d5151',
    'balaidos-24k': '23460:7bbf9e9a53ead17a',
    'riazor-33k': '32576:895488dddf8015be',
    'martinez-valero-31k': '31436:4c35cbefe6347b2f',
    'cornella-38k': '37636:b8fc16cf420dbfcf',
    'coliseum-11k': '10756:1a5342ae07a31ca7',
    'ciutat-de-valencia-26k': '26316:a50c1575cbc96cd5',
    'la-rosaleda-30k': '30164:f6b5640fa2e6490b',
    'el-sadar-24k': '23504:6953254a00b8641b',
    'el-sardinero-22k': '22116:05dfbd46a41588e6',
    'vallecas-15k': '14600:58a89d9d12951839',
    'la-cartuja-69k': '68876:9ea5ba9529db6614',
    'bernabeu-83k': '83040:22bde335b954a2d3',
    'anoeta-42k': '42576:52ef4f4a25b9dfd0',
    'sanchez-pizjuan-44k': '43532:75b2112fe997400e',
    'mestalla-49k': '49776:b2f92306eaaebf4b',
    'la-ceramica-23k': '22788:0b147c3be8e52f0a',
    // The ultras' grounds of five more countries (October 2026).
    'velodrome-67k': '66459:804df73b2da75b6e',
    'parc-des-princes-48k': '47514:16fd2b27213b4af1',
    'bollaert-38k': '37632:446020b1c2c29f60',
    'groupama-stadium-59k': '58277:529d67d62e980bb5',
    'pierre-mauroy-50k': '49874:2b50f3f7c2a32937',
    'roazhon-park-30k': '29722:d80b38602f762ea4',
    'rams-park-53k': '53323:68be28d01976d2a6',
    'sukru-saracoglu-47k': '47262:e352f489092c3646',
    'tupras-stadyumu-42k': '43154:ad932ee63e8f7253',
    'papara-park-41k': '41783:9a3a9765f509a391',
    'gursel-aksel-23k': '23509:69447fe5af5162c3',
    'mohammed-v-45k': '46114:7ad071be87744a20',
    'moulay-abdellah-69k': '68453:93e927b27025b3d0',
    'grand-stade-tanger-75k': '74730:2e2e9f65f9c67ccc',
    'fes-stadium-35k': '35818:c4001538b12eccf6',
    'stade-5-juillet-64k': '64706:7e20c1dcde873d66',
    'hocine-ait-ahmed-51k': '49722:05e534a4795928f5',
    'miloud-hadefi-40k': '40000:960324da695a63b5',
    'nelson-mandela-41k': '40004:e98bfb1b436c7326',
    'ali-la-pointe-40k': '39692:4bb77fbf6b469086',
    'chang-arena-33k': '32203:479909ea29900d69',
    'pat-stadium-12k': '12028:c3d2955d1f538961',
    'thunderdome-15k': '14786:5d12ca4d2ab406fb',
    // Al-Zawraa's ground (November 2026), re-laid on 6, 8 and 9 November
    // from the ultras' photographs (low side stands, gates, corner blocks;
    // stairs only at the gates, the tunnel under the Z; then the blocks
    // counted seat by seat: 43 across, 18 and 14 rows, a 0.36 m pitch)
    // before its first push. Frozen at first release: re-take this only
    // before that push.
    'al-zawraa-15k': '19598:4e7bdb5b3e26b869',
    'al-shaab-36k': '36059:dbcbac0a291d60e8',
  };
  for (const [id, want] of Object.entries(FROZEN)) {
    const tpl = cat.templateById(id);
    if (!tpl) throw new Error(`venue: ${id} no longer resolves — designs saved on it cannot open`);
    const got = fp(generateSeatMap(tpl));
    if (got !== want) throw new Error(`venue: ${id} seat map changed (${want} -> ${got}) — saved designs would shift`);
  }

  // The earlier Al-Awwal resolves, unchanged, but is not offered, and points at the new one.
  if (cat.STADIUM_CATALOG.some((e) => e.id === 'community-alawwal-park-25k')) throw new Error('venue: the legacy Al-Awwal is still in the catalogue');
  if (cat.entryById('community-alawwal-park-25k')?.meta.supersededBy !== 'alawwal-park-26k') throw new Error('venue: the legacy Al-Awwal does not point at its replacement');

  // So does the earlier Al-Faisal, from before it had its real blocks.
  if (cat.STADIUM_CATALOG.some((e) => e.id === 'alfaisal-stadium-27k')) throw new Error('venue: the legacy Al-Faisal is still in the catalogue');
  if (cat.entryById('alfaisal-stadium-27k')?.meta.supersededBy !== 'alfaisal-jeddah-27k') throw new Error('venue: the legacy Al-Faisal does not point at its replacement');

  // The legacy Jewel resolves but is not offered for new designs.
  if (cat.STADIUM_CATALOG.some((e) => e.id === 'community-jewel-jeddah-62k')) throw new Error('venue: the legacy Jewel is still in the catalogue');
  if (cat.entryById('community-jewel-jeddah-62k')?.meta.supersededBy !== 'jewel-jeddah-60k') throw new Error('venue: the legacy Jewel does not point at its replacement');
  // A design on a layout rebuilt twice is offered the newest, not the one in between.
  for (const [from, to] of [['community-jewel-jeddah-62k', 'jewel-jeddah-60k-rb'], ['community-alawwal-park-25k', 'alawwal-park-26k-rb'], ['community-kingdom-arena-28k', 'kingdom-arena-26k-rb'], ['jewel-jeddah-60k', 'jewel-jeddah-60k-rb'], ['alfaisal-stadium-27k', 'alfaisal-jeddah-27k']]) {
    if (cat.newestLayout(from)?.id !== to) throw new Error(`venue: a design on ${from} is offered ${cat.newestLayout(from)?.id}, not ${to}`);
  }
  if (cat.newestLayout('jewel-jeddah-60k-rb') !== undefined) throw new Error('venue: the Jewel in its real blocks is offered a newer layout');
  const shipped = cat.shippedTemplates();
  const shippedIds = shipped.map((t) => t.id);
  if (new Set(shippedIds).size !== shippedIds.length) throw new Error('venue: a ground ships twice');
  for (const e of cat.STADIUM_CATALOG.filter((x) => x.meta.source === 'builtin')) {
    if (!shippedIds.includes(e.id)) throw new Error(`venue: ${e.id} is not in shippedTemplates — the server would refuse designs on it`);
  }
  // The server and the share pages use them — not the three generic bowls.
  const srv = vdRead('server/src/server.ts', 'utf8');
  if (!/shippedTemplateInfo\(\)/.test(srv)) throw new Error('venue: the server does not know the shipped grounds');
  for (const f of ['src/share.ts', 'src/seat.ts', 'src/community.ts']) {
    if (/TEMPLATES\.find\(/.test(vdRead(f, 'utf8'))) throw new Error(`venue: ${f} still resolves only the generic bowls`);
  }

  // The design-view marks use the editor's width; they must agree.
  const { EDITOR_UNITS } = await import('../src/core/seatmap');
  if (!vdRead('src/core/venueDetails.ts', 'utf8').includes(`const EDITOR_W = ${EDITOR_UNITS.width};`)) throw new Error('venue: EDITOR_W drifted from the seat map editor width');

  // The Jewel as offered (in its real blocks since October 2026, jewel-jeddah-60k-rb;
  // the layout before is frozen above) against the real stadium (StadiumDB):
  // 23,473 / 22,244 / 14,038.
  const jt = cat.templateById('jewel-jeddah-60k-rb')!;
  const jm = generateSeatMap(jt);
  if (fp(generateSeatMap(jt)) !== fp(jm)) throw new Error('venue: the Jewel is not deterministic');
  const perTier = [0, 0, 0];
  for (let i = 0; i < jm.count; i++) perTier[jm.tierOf[i]]++;
  const REAL = [23473, 22244, 14038];
  REAL.forEach((r, k) => {
    if (Math.abs(perTier[k] - r) / r > 0.02) throw new Error(`venue: Jewel tier ${k} has ${perTier[k]} seats, the real one ${r}`);
  });
  if (Math.abs(jm.count - 60241) / 60241 > 0.02) throw new Error(`venue: Jewel total ${jm.count} vs 60,241`);

  // No seat on the pitch, and room round it: the first cut put the corner
  // seats 0.4 m from the corner flag. Sides, ends and corners all clear 7 m.
  let nearest = Infinity;
  for (let i = 0; i < jm.count; i++) {
    const x = Math.abs(jm.pos3[i * 3]);
    const z = Math.abs(jm.pos3[i * 3 + 2]);
    const dist = x <= 52.5 && z <= 34 ? -1 : Math.hypot(Math.max(0, x - 52.5), Math.max(0, z - 34));
    if (dist < nearest) nearest = dist;
  }
  if (nearest < 7) throw new Error(`venue: a Jewel seat is ${nearest.toFixed(2)} m from the pitch`);

  // Lanes: two tunnels in the lower tier, both at the corners of the main
  // stand (the royal box side), as at the real ground — nothing cut above them.
  const lines = vd.laneLines(jt);
  if (lines.length !== 2) throw new Error('venue: the Jewel should have two vehicle tunnels');
  const vipU = jt.details?.zones?.find((z) => z.kind === 'vip')?.centerU;
  if (vipU === undefined || lines.some((l) => vd.du(Math.atan2(l.z / jt.plan.b, l.x / jt.plan.a) / (2 * Math.PI), vipU) > 0.25)) {
    throw new Error('venue: a Jewel tunnel is not on the royal box side');
  }
  if (new Set(jt.details!.lanes!.map((l) => l.corner)).size !== 2 || !jt.details!.lanes!.every((l) => l.corner.startsWith('south'))) {
    throw new Error('venue: the Jewel tunnels should be the two south corners');
  }
  const rowInTier = (i: number): number => jm.rowOf[i] - jt.tiers.slice(0, jm.tierOf[i]).reduce((n, t) => n + t.rows, 0);
  let overRoof = 0;
  for (let i = 0; i < jm.count; i++) {
    const x = jm.pos3[i * 3];
    const z = jm.pos3[i * 3 + 2];
    if (vd.inLane(lines, jm.tierOf[i], x, z, rowInTier(i))) throw new Error('venue: a seat was generated inside a vehicle lane');
    if (vd.inLane(lines, jm.tierOf[i], x, z)) overRoof++;
  }
  // Sized like the real tunnels, not a slot through the stand: an ambulance's
  // width and headroom, open only for the front rows, seats over the roof.
  for (const l of lines) {
    const cut = vd.laneCut(jt, l.lane);
    const headroom = cut.backY - 0.7;
    if (l.lane.widthM < 4 || l.lane.widthM > 6) throw new Error(`venue: a Jewel tunnel is ${l.lane.widthM} m wide`);
    if (headroom < 3.5 || headroom > 6) throw new Error(`venue: a Jewel tunnel has ${headroom.toFixed(1)} m of headroom`);
    if (cut.back > vd.tierEdges(jt, l.lane.tier).back * 0.5) throw new Error('venue: a Jewel tunnel cuts more than half its tier');
  }
  if (overRoof < 2 * 60) throw new Error(`venue: only ${overRoof} seats sit over the tunnel roofs`);
  const noLanes = generateSeatMap({ ...jt, details: { ...jt.details, lanes: [] } });
  const tierCount = (m: typeof jm, k: number): number => { let n = 0; for (let i = 0; i < m.count; i++) if (m.tierOf[i] === k) n++; return n; };
  const removed = noLanes.count - jm.count;
  if (removed < 2 * 50 || removed > 2 * 150) throw new Error(`venue: the lanes removed ${removed} seats`);
  if (tierCount(noLanes, 1) !== tierCount(jm, 1) || tierCount(noLanes, 2) !== tierCount(jm, 2)) throw new Error('venue: a lower-tier lane cut the tiers above it');
  // A lane is one corner's, never the opposite one's.
  for (const l of lines) {
    const opp = { ...l, x: -l.x, z: -l.z };
    if (vd.inLane([l], 0, opp.x + l.dx * -5, opp.z + l.dz * -5)) throw new Error('venue: a lane reaches across the pitch');
  }

  // Premium zones: gold and silver on the main stand, the royal box above.
  const zc = vd.zoneCounts(jm, jt);
  if (!(zc.gold > 500 && zc.silver > 500)) throw new Error(`venue: gold/silver platforms too small ${JSON.stringify(zc)}`);
  if (Math.abs(zc.vip - 486) / 486 > 0.2) throw new Error(`venue: royal box has ${zc.vip} seats; the real one 486`);
  const nt = vd.noTifoMask(jm, jt)!;
  const codes = vd.seatZones(jm, jt);
  for (let i = 0; i < jm.count; i++) {
    if (nt[i] && codes[i] !== vd.ZONE_CODE.vip) throw new Error('venue: a seat outside the royal box is barred from the tifo');
  }
  // The lamps hang from the crown they claim to: just under its opening edge.
  const { jewelFrame } = await import('../src/render/simulator/jewel');
  const jf = jewelFrame(jt);
  const mount = jt.lighting?.mount;
  if (!mount || mount.y > jf.Y_IN - 1.5 || mount.y < jf.Y_IN - 6 || mount.offset < jf.R_IN || mount.offset > jf.R_IN + 6) {
    throw new Error(`venue: the Jewel's lamps are not on its crown (mount ${JSON.stringify(mount)}, opening ${jf.R_IN} m at ${jf.Y_IN.toFixed(1)} m)`);
  }
  // The royal box is locked in the design itself: nothing can paint it.
  {
    const { DesignStore: DSL } = await import('../src/core/design');
    const st = new DSL(jm, ['#000000', '#ff0000']);
    st.fillAll(1);
    st.setLockedSeats(nt);
    const lockedIdx = [...nt.keys()].filter((i) => nt[i]);
    if (lockedIdx.some((i) => st.cells[i] !== 0)) throw new Error('venue: locking did not clear the royal box');
    st.beginStroke();
    if (st.paint(lockedIdx[0], 1)) throw new Error('venue: a locked seat took paint');
    st.commitStroke();
    st.transform(() => 1);
    st.loadCells(new Uint8Array(jm.count).fill(1));
    if (lockedIdx.some((i) => st.cells[i] !== 0)) throw new Error('venue: fill or load painted the royal box');
    st.undo();
    if (lockedIdx.some((i) => st.cells[i] !== 0)) throw new Error('venue: undo painted the royal box');
    if (st.cells.filter((c, i) => c === 1 && !nt[i]).length === 0) throw new Error('venue: locking stopped ordinary seats taking paint');
  }
  const marks = vd.venueMarks(jm, jt);
  if (marks.filter((m) => m.kind === 'lane').length !== 2 || marks.filter((m) => m.kind !== 'lane').length !== 3) throw new Error('venue: the design view marks are wrong');
  // Grounds without details are untouched by all of it.
  if (vd.seatZones(map, DEFAULT_TEMPLATE).some((c) => c !== 0) || vd.laneLines(DEFAULT_TEMPLATE).length) throw new Error('venue: a ground without details got some');

  // Strings, in both languages.
  const i18nSrc = (vdRead('src/ui/i18n/strings.ts', 'utf8') + vdRead('src/ui/i18n/maps.ts', 'utf8') + vdRead('src/ui/i18n.ts', 'utf8'));
  for (const k of ['venue.gold', 'venue.silver', 'venue.vip', 'venue.lane', 'sp.lanes', 'sp.vipSeats', 'sp.boxes', 'sp.screens', 'sp.superseded', 'sp.useNewer', 'stad.jewelJeddahOld']) {
    const i = i18nSrc.indexOf(`'${k}': {`);
    if (i < 0) throw new Error(`venue: no string for ${k}`);
    const body = i18nSrc.slice(i, i + 700);
    if (!/\ben:/.test(body) || !/\bar:/.test(body)) throw new Error(`venue: ${k} is missing en or ar`);
  }
  const ovSrc = vdRead('src/render/simulator/overlay.ts', 'utf8');
  for (const k of ['secStadium', 'screenShows', 'screen.stadium', 'screen.tifo', 'screen.image', 'screenImage', 'screenHint', 'screenBad']) {
    const i = ovSrc.indexOf(`'${k}': {`) >= 0 ? ovSrc.indexOf(`'${k}': {`) : ovSrc.indexOf(`  ${k}: {`);
    if (i < 0) throw new Error(`venue: no overlay string for ${k}`);
    const body = ovSrc.slice(i, i + 500);
    if (!/\ben:/.test(body) || !/\bar:/.test(body)) throw new Error(`venue: overlay ${k} is missing en or ar`);
  }
  console.log(
    `venue: 15 seat maps frozen and unchanged | Jewel ${perTier.join(' / ')} (real 23,473 / 22,244 / 14,038) = ${jm.count}, ${nearest.toFixed(1)} m clear of the pitch` +
      ` | 2 tunnels (main-stand corners), ${removed} seats removed, ${overRoof} over their roofs, tiers above untouched | gold ${zc.gold}, silver ${zc.silver}, royal box ${zc.vip}` +
      ` | ${shipped.length} grounds the server can save against`,
  );
}

// --- Kingdom Arena: four separate stands, an enclosed hall ------------------
// Rebuilt October 2026 as a NEW template (kingdom-arena-26k), and laid out in
// its real blocks later that month (kingdom-arena-26k-rb); the earlier ones
// are legacy grounds. Checked against the photographs and against the
// building it has to fit in.
{
  const cat = await import('../src/core/stadiumCatalog');
  const ss = await import('../src/core/standSpans');
  const { kingdomFrame } = await import('../src/render/simulator/kingdom');
  const { readFileSync: kRead } = await import('node:fs');
  const OLD = 'community-kingdom-arena-28k';
  const NEW = 'kingdom-arena-26k-rb';
  if (cat.STADIUM_CATALOG.some((e) => e.id === OLD || e.id === 'kingdom-arena-26k')) throw new Error('kingdom: an earlier Kingdom Arena is still offered');
  if (cat.newestLayout(OLD)?.id !== NEW) throw new Error('kingdom: the earlier Kingdom Arena does not lead to its replacement');
  if (!cat.shippedTemplates().some((t) => t.id === OLD) || !cat.shippedTemplates().some((t) => t.id === NEW)) throw new Error('kingdom: both Kingdom Arenas must be saveable');
  const kt = cat.templateById(NEW)!;
  const km = generateSeatMap(kt);
  if (!kt.indoor) throw new Error('kingdom: the arena is not marked indoor');

  // 26,700 was announced for the public after the December 2024 expansion
  // (Turki Al-Sheikh), before it was built; the photographs show the stands
  // holding about 22,300 numbered seats, the rest in the boxes and lounges.
  if (Math.abs(km.count - 22300) / 22300 > 0.02) throw new Error(`kingdom: ${km.count} seats, the photographs' 22,300`);
  // Every seat is in one of its tier's stands, on the right side, within its length and rows.
  const per: Record<string, number> = {};
  const rowsBefore = (t: number): number => kt.tiers.slice(0, t).reduce((n, x) => n + x.rows, 0);
  for (let i = 0; i < km.count; i++) {
    const t = km.tierOf[i];
    const tier = kt.tiers[t];
    const x = km.pos3[i * 3];
    const z = km.pos3[i * 3 + 2];
    const row = km.rowOf[i] - rowsBefore(t);
    const radial = tier.baseOffset + row * tier.rowDepth;
    const span = ss.spanAt(tier, kt.plan, radial, x, z);
    if (!span || row >= (span.rows ?? tier.rows)) throw new Error(`kingdom: seat ${i} is outside its tier's stands`);
    per[`${t}:${span.side}`] = (per[`${t}:${span.side}`] ?? 0) + 1;
  }
  // The shape of the ground: two equal ends, the north stand the biggest side,
  // an upper tier on the north stand only, the main stand the smallest.
  if (per['0:east'] !== per['0:west']) throw new Error(`kingdom: the two ends differ ${JSON.stringify(per)}`);
  if (Object.keys(per).some((k) => k.startsWith('1:') && k !== '1:north')) throw new Error('kingdom: an upper tier outside the north stand');
  if (!(per['0:south'] < per['0:north'] && per['0:south'] < per['0:east'])) throw new Error(`kingdom: the main stand should be the low one ${JSON.stringify(per)}`);
  // Room round the pitch, and open corners: nothing within 7 m of the pitch,
  // and no seat in a corner (|x| past the side stands and |z| past the ends at once).
  let nearest = Infinity;
  let cornerSeats = 0;
  for (let i = 0; i < km.count; i++) {
    const x = Math.abs(km.pos3[i * 3]);
    const z = Math.abs(km.pos3[i * 3 + 2]);
    const d = x <= 52.5 && z <= 34 ? -1 : Math.hypot(Math.max(0, x - 52.5), Math.max(0, z - 34));
    nearest = Math.min(nearest, d);
    if (x > 58.5 && z > 41.6) cornerSeats++;
  }
  if (nearest < 7) throw new Error(`kingdom: a seat ${nearest.toFixed(2)} m from the pitch`);
  if (cornerSeats) throw new Error(`kingdom: ${cornerSeats} seats in the corners, which are open at the real ground`);
  // ...and the concrete leaves them open too: no part of any stand in a corner.
  // (It used to follow the plan curve round the corner, past its seats.)
  const { buildStands } = await import('../src/render/simulator/stands');
  const THREEk = await import('three');
  let cornerVerts = 0;
  const xMax = Math.max(...kt.tiers.flatMap((t) => (t.stands ?? []).filter((s) => s.side === 'north' || s.side === 'south').map((s) => s.halfLength))) + 0.6;
  const zMax = Math.max(...kt.tiers.flatMap((t) => (t.stands ?? []).filter((s) => s.side === 'east' || s.side === 'west').map((s) => s.halfLength))) + 0.6;
  buildStands(kt, false).traverse((o) => {
    const m = o as InstanceType<typeof THREEk.Mesh>;
    if (!m.isMesh) return;
    const pa = m.geometry.attributes.position;
    for (let i = 0; i < pa.count; i++) if (Math.abs(pa.getX(i)) > xMax && Math.abs(pa.getZ(i)) > zMax) cornerVerts++;
  });
  if (cornerVerts) throw new Error(`kingdom: ${cornerVerts} points of the stands' concrete are in the open corners`);
  // The building: 220 x 150 m and 47 m high, every seat inside it and under its roof.
  const F = kingdomFrame(kt);
  const len = 2 * (F.X + F.WALL);
  const wid = F.Z_N - F.Z_S + 2 * F.WALL;
  if (Math.abs(len - 220) > 10 || Math.abs(wid - 150) > 10 || F.ROOF_HIGH !== 47) throw new Error(`kingdom: the building is ${len.toFixed(0)} x ${wid.toFixed(0)} m, the real one 220 x 150`);
  for (let i = 0; i < km.count; i++) {
    const x = Math.abs(km.pos3[i * 3]);
    const y = km.pos3[i * 3 + 1];
    const z = km.pos3[i * 3 + 2];
    if (x > F.X - 2 || z < F.Z_S + 2 || z > F.Z_N - 2) throw new Error(`kingdom: seat ${i} is outside the hall`);
    const ceiling = x > F.HIGH_X ? F.CEIL_LOW : F.TRUSS_LO;
    if (y + 3 > ceiling) throw new Error(`kingdom: seat ${i} has no headroom under the roof`);
  }
  // Boxes: 20 on the main stand and 14 opposite (34). Screens: the centre-hung
  // board, one over each end, one on each corner column.
  const d = kt.details!;
  const boxes = (d.boxes ?? []).reduce((n, b) => n + b.count, 0) + (d.hospitality ? d.hospitality.boxFloors * d.hospitality.boxesPerFloor : 0);
  if (boxes !== 34) throw new Error(`kingdom: ${boxes} boxes, the real ground 34`);
  if (!d.centreScreen || !d.cornerScreens || (d.screens ?? []).length !== 2) throw new Error('kingdom: the screens are not the real ones');
  // The cameras stay inside the hall, under the roof, and out of the hospitality block.
  const simSrc = kRead('src/render/simulator/index.ts', 'utf8');
  const shotsSrc = simSrc.slice(simSrc.indexOf('if (baseGroundId(this.template.id) === KINGDOM_ID) {\n      // Under the roof: every camera'), simSrc.indexOf("seatShot(this.map, 'crowd'),"));
  const b = kt.plan.b;
  const shotPos = [...shotsSrc.matchAll(/position: \[([^\]]+)\]/g)].map((mm) => mm[1].split(',').map((v) => Function('b', `return ${v}`)(b) as number));
  if (shotPos.length < 6) throw new Error('kingdom: could not read the camera shots');
  const hosp = { x: F.HOSP_HALF, z0: F.Z_S, z1: -(b + F.HOSP_FRONT), y: F.HOSP_FLOORS[F.HOSP_FLOORS.length - 1].y + F.HOSP_FLOORS[F.HOSP_FLOORS.length - 1].h + 1.6 };
  for (const [x, y, z] of shotPos) {
    const ceiling = Math.abs(x) > F.HIGH_X ? F.CEIL_LOW : F.TRUSS_LO;
    if (Math.abs(x) > F.X || z < F.Z_S || z > F.Z_N || y > ceiling - 1) throw new Error(`kingdom: a camera shot at ${x},${y},${z} is outside the hall`);
    if (Math.abs(x) < hosp.x && z > hosp.z0 && z < hosp.z1 && y < hosp.y) throw new Error(`kingdom: a camera shot at ${x},${y},${z} is inside the hospitality block`);
  }
  // Indoors: no rain on the pitch, the hall lit by its floods at any hour.
  if (!/const here: Weather = this\.template\.indoor \? 'clear' : w;/.test(simSrc)) throw new Error('kingdom: it can rain indoors');
  if (!/this\.template\.indoor \? SKIES\.night/.test(simSrc)) throw new Error('kingdom: daylight inside the hall');
  // Strings, in both languages.
  const ks = (kRead('src/ui/i18n/strings.ts', 'utf8') + kRead('src/ui/i18n/maps.ts', 'utf8') + kRead('src/ui/i18n.ts', 'utf8'));
  if (!/'stad\.kingdomArenaOld': \{ en: '[^']+', ar: '[^']+' \}/.test(ks) || !/'kingdom-arena-26k': 'stad\.kingdomArena'/.test(ks)) throw new Error('kingdom: the names are missing');
  console.log(
    `kingdom: ${km.count} seats (22,300 in the photographs) | ends ${per['0:east']} + ${per['0:west']}, north ${per['0:north']} + ${per['1:north']} upper, main ${per['0:south']}` +
      ` | ${nearest.toFixed(1)} m clear of the pitch, corners open (seats and concrete) | hall ${len.toFixed(0)} x ${wid.toFixed(0)} x ${F.ROOF_HIGH} m | ${boxes} boxes | ${shotPos.length} cameras inside`,
  );
}

// --- Match Day: floodlight brightness and Hide tifo --------------------------
// Both are views of the same match, not settings of the design: the floodlight
// level starts at the rig as designed, the tifo starts on the seats, neither
// is remembered between visits, and both survive a quality rebuild because
// applyState puts them back.
{
  const { readFileSync: vRead } = await import('node:fs');
  const ov = vRead('src/render/simulator/overlay.ts', 'utf8');
  const sim = vRead('src/render/simulator/index.ts', 'utf8');
  const fx = vRead('src/render/simulator/effects.ts', 'utf8');
  const need: [string, boolean][] = [
    ['floodLevel starts at 1', /\n\s*floodLevel:\s*1,/.test(ov)],
    ['tifoHidden starts false', /\n\s*tifoHidden:\s*false,/.test(ov)],
    ['both re-applied on rebuild', /sim\.setFloodlightLevel\(state\.floodLevel\)/.test(ov) && /sim\.setTifoHidden\(state\.tifoHidden\)/.test(ov)],
    ['neither is persisted', !/(floodLevel|tifoHidden)[^\n]*localStorage|localStorage[^\n]*(floodLevel|tifoHidden)/.test(ov)],
    ['the slider is 10%..150%', /rng\(0\.1, 1\.5, state\.floodLevel, 0\.05\)/.test(ov)],
    ['effects clamp the level to 0.1..1.5', /Math\.max\(0\.1, Math\.min\(1\.5,/.test(fx)],
    ['hidden seats show the ground\'s colour, not the design', /const cell = this\.tifoHidden \? 0 : this\.store\.cells\[i\]/.test(sim)],
    ['no card is held up while hidden', /if \(this\.tifoHidden\) return false;/.test(sim)],
    ['a show puts the tifo back', /playReveal\(mode: RevealMode, durationMs = 4500\): void \{\n\s*this\.showTifoForShow\(\);/.test(sim) && /playTimeline\(tl: Timeline, loop = false\): void \{\n\s*this\.showTifoForShow\(\);/.test(sim)],
  ];
  const bad = need.filter(([, ok]) => !ok).map(([n]) => n);
  if (bad.length) throw new Error('match day view: ' + bad.join('; '));
  for (const k of ['floodLevel', 'tip.floodLevel', 'hideTifo', 'showTifo', 'tip.hideTifo', 'tifoBack', 'hTifo']) {
    const i = ov.indexOf(`'${k}': {`) >= 0 ? ov.indexOf(`'${k}': {`) : ov.indexOf(`  ${k}: {`);
    const body = i < 0 ? '' : ov.slice(i, i + 300);
    if (!/\ben:/.test(body) || !/\bar:/.test(body)) throw new Error(`match day view: "${k}" is missing en or ar`);
  }
  console.log(`match day view: floodlight level and Hide tifo start as designed, survive a rebuild, never persist, 7 strings in en + ar`);
}

// ---------------------------------------------------------------------------
// Layers.
//
// Text, pictures and shapes stay movable layers above one Paint layer for the
// life of a project; `store.cells` is the stack flattened. These are the rules
// the editor, the saves and every export depend on, checked on a real bowl
// with raster-free "moved area" layers (the browser half is e2e-layers.mjs).
await (async () => {
  const { ObjectLayer: LyObjects } = await import('../src/core/objects');
  const { Composer: LyComposer } = await import('../src/core/composer');
  const { fingerprint, HOLE: _HOLE } = await import('../src/core/layers');
  const { brushStamp, floodFill: lyFlood } = await import('../src/core/tools');
  const { SpatialHash } = await import('../src/core/spatialHash');
  const { TIFO_FONTS } = await import('../src/core/text');
  const { EDITOR_UNITS: LU } = await import('../src/core/seatmap');
  const { DesignStore: LyStore } = await import('../src/core/design');
  void _HOLE;
  const DesignStore = LyStore;
  const ObjectLayer = LyObjects;
  const Composer = LyComposer;
  const floodFill = lyFlood;
  const EDITOR_UNITS = LU;
  const map = generateSeatMap(DEFAULT_TEMPLATE);
  const W = EDITOR_UNITS.width;
  let fails = 0;
  const ok = (name: string, cond: boolean, extra = ''): void => { console.log(`layers: ${name}`, cond ? 'ok' : `FAILED${extra ? ' — ' + extra : ''}`); if (!cond) fails++; };

  const store = new DesignStore(map, ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff']);
  const layer = new ObjectLayer();
  const comp = new Composer(map, store, layer, { wrapWidth: W });
  const hash = new SpatialHash(map);

  // A flat design: paint 1 everywhere, a stripe of 2.
  store.fillAll(1);
  ok('no layers: cells are the paint', fingerprint(store.cells) === fingerprint(store.base));

  // A seat roughly in the middle of the bowl.
  const mid = hash.nearest(W * 0.25, (map.bounds.minY + map.bounds.maxY) / 2, 40);
  const mx = map.xy[mid * 2], my = map.xy[mid * 2 + 1];
  // A 3x3 grid cells object of colour 2 around it.
  const g = { cols: 4, rows: 4, data: new Int16Array(16).fill(2) };
  const o = layer.addCells({ cx: mx, cy: my, width: 60, height: 60, colorIndex: 0, tier: null, grid: g, gridKey: 'c' });
  ok('an object shows on the seats', store.cells[mid] === 2 && store.base[mid] === 1);
  const covered = [...store.cells].filter((v) => v === 2).length;
  ok('it covers a patch', covered > 20, `${covered} seats`);

  // Move it: the old place shows paint again.
  layer.beginGesture();
  layer.mutate(o.id, { cx: mx + 200 });
  layer.endGesture();
  ok('moving it uncovers the paint', store.cells[mid] === 1);
  ok('and covers the new place', store.cells[hash.nearest(mx + 200, my, 40)] === 2);
  store.undo();
  ok('one undo puts it back', store.cells[mid] === 2);
  store.redo();
  ok('redo moves it again', store.cells[mid] === 1);
  store.undo();

  // Touch up: brush colour 3 over the object.
  store.beginStroke();
  brushStamp(store, hash, mx, my, 4, 3, 8);
  store.commitStroke();
  ok('a stroke over the object touches it up', store.cells[mid] === 3 && store.base[mid] === 1 && !!layer.get(o.id)!.touch);
  layer.beginGesture(); layer.mutate(o.id, { cx: mx + 200 }); layer.endGesture();
  const newSeat = hash.nearest(mx + 200, my, 40);
  ok('the touch-up moves with it', store.cells[newSeat] === 3, `got ${store.cells[newSeat]}`);
  ok('and the paint under the old place is untouched', store.cells[mid] === 1);
  store.undo(); // move back
  store.undo(); // touch-up
  ok('undo removes the touch-up', store.cells[mid] === 2 && !layer.get(o.id)!.touch);

  // Eraser over the object cuts a hole to the paint.
  store.beginStroke();
  brushStamp(store, hash, mx, my, 2, 0, 8);
  store.commitStroke();
  ok('the eraser on an object cuts a hole to the paint', store.cells[mid] === 1, `got ${store.cells[mid]}`);
  store.undo();
  store.beginStroke();
  for (let k = 0; k < 4; k++) brushStamp(store, hash, mx + k * 0.3, my, 4, 0, 8);
  store.commitStroke();
  ok('an eraser stroke going back over its hole leaves the paint alone', store.cells[mid] === 1 && store.base[mid] === 1, `shown ${store.cells[mid]} paint ${store.base[mid]}`);
  store.undo();
  ok('undo fills the hole', store.cells[mid] === 2);

  // Fill base paints behind, never over.
  store.fillAll(4);
  ok('fill base paints the paint layer only', store.cells[mid] === 2 && store.base[mid] === 4);
  store.undo();

  // Hide.
  layer.update(o.id, { hidden: true });
  ok('a hidden layer is left out of the seats', store.cells[mid] === 1);
  store.undo();
  ok('undo shows it', store.cells[mid] === 2);

  // Lock: brush refused.
  layer.update(o.id, { locked: true });
  store.beginStroke(); brushStamp(store, hash, mx, my, 4, 3, 8); store.commitStroke();
  ok('a locked layer cannot be painted on', store.cells[mid] === 2 && comp.lockedHit?.id === o.id);
  layer.update(o.id, { locked: false });

  // Merge into paint.
  const n = comp.merge(o.id);
  ok('merge writes it into the paint', store.base[mid] === 2 && store.cells[mid] === 2 && layer.list().length === 0, `${n} seats`);
  store.undo();
  ok('one undo un-merges', layer.list().length === 1 && store.base[mid] === 1 && store.cells[mid] === 2);

  // Flood fill over an object touches it up (region by what you see).
  store.beginStroke(); floodFill(store, map, mid, 4, 'section'); store.commitStroke();
  ok('fill over a picture fills the picture', store.cells[mid] === 4 && store.base[mid] === 1);
  store.undo();

  // Save and reload the stack.
  const doc = comp.toDoc()!;
  const cellsBefore = store.cells.slice();
  const store2 = new DesignStore(map, store.palette);
  store2.loadCells(cellsBefore);
  const layer2 = new ObjectLayer();
  const comp2 = new Composer(map, store2, layer2, { wrapWidth: W });
  const restored = comp2.loadDoc(JSON.parse(JSON.stringify(doc)), TIFO_FONTS);
  ok('a saved stack comes back', restored && layer2.list().length === 1 && store2.base[mid] === 1 && store2.cells[mid] === 2);
  ok('the restored seats are the saved seats', fingerprint(store2.cells) === fingerprint(cellsBefore));
  const store3 = new DesignStore(map, store.palette);
  const other = cellsBefore.slice(); other[mid] = 4;
  store3.loadCells(other);
  const comp3 = new Composer(map, store3, new ObjectLayer(), { wrapWidth: W });
  ok('a stack is refused for seats it was not saved with', !comp3.loadDoc(doc, TIFO_FONTS) && store3.cells[mid] === 4);

  // Lift a painted region into a layer.
  store.undo(); store.undo(); // (get a clean-ish base)
  layer.clear(false);
  store.paintBaseOnly(() => { store.beginStroke(); for (let i = 0; i < map.count; i++) store.paint(i, 1); store.commitStroke(); });
  const region: number[] = [];
  const hs: number[] = []; hash.queryDisc(mx, my, 20, hs); for (const i of hs) region.push(i);
  store.beginStroke(); for (const i of region) store.paint(i, 3); store.commitStroke();
  const snap = store.cells.slice();
  const lifted = comp.lift(region);
  ok('make movable lifts the region into a layer', !!lifted && layer.list().length === 1);
  ok('lifting changes nothing you can see', fingerprint(store.cells) === fingerprint(snap));
  ok('the gap under it takes the surrounding colour', region.every((i) => store.base[i] === 1));
  layer.beginGesture(); layer.mutate(lifted!.id, { cx: lifted!.cx + 300 }); layer.endGesture();
  const moved = region.filter((i) => store.cells[i] === 3).length;
  const landed = [...store.cells].filter((v) => v === 3).length;
  ok('moving it moves the art', moved === 0 && Math.abs(landed - region.length) <= region.length * 0.25, `${landed} seats vs ${region.length}`);
  store.undo(); store.undo();
  ok('undo lift in one step (after undoing the move)', layer.list().length === 0 && fingerprint(store.cells) === fingerprint(snap));

  // Rotation: 90 degrees swaps width and height coverage.
  layer.clear(false);
  const tall = layer.addCells({ cx: mx, cy: my, width: 200, height: 20, colorIndex: 0, tier: null, grid: { cols: 2, rows: 2, data: new Int16Array(4).fill(2) }, gridKey: 'c' });
  const wide0 = [...store.cells].reduce((n, v) => n + (v === 2 ? 1 : 0), 0);
  layer.update(tall.id, { rotation: 90 });
  const probeUp = hash.nearest(mx, my - 60, 10);
  ok('rotation turns the footprint', store.cells[probeUp] === 2 && store.cells[hash.nearest(mx + 80, my, 10)] !== 2, `${wide0} seats before`);

  // Seam: an object across u=0 covers both ends.
  layer.update(tall.id, { rotation: 0, cx: 2, width: 60 });
  const east = hash.nearest(W - 10, my, 20), west = hash.nearest(15, my, 20);
  ok('an object across the seam covers both ends', store.cells[east] === 2 && store.cells[west] === 2);

  // Palette remap keeps objects and paint in step.
  store.remapToPalette(['#000000', '#fefefe', '#ee0000', '#00ee00', '#0000ee']);
  ok('a palette remap keeps objects', store.cells[east] === 2);
  // The AI's pictures arrive as layers, kept to their stand, not baked.
  const aiSrc = roofRead('src/ui/aiPanel.ts', 'utf8');
  ok('AI pictures are layers kept inside their region', !/objects\.bake\(/.test(aiSrc) && /keep: region/.test(aiSrc));
  // Only the owner is sent a design's layers; a copy for anyone else is flat.
  const routesSrc = roofRead('server/src/routes.ts', 'utf8');
  // ownsDesign (audit round five) is the owner check, signed in only.
  // Since P2.5 the owner's branch returns the scene as stored and everyone
  // else gets the stripped copy (kept by its stored hash, or stripped in the
  // scene worker); test:security checks the behaviour itself.
  ok('the scene route keeps the layers to the owner',
    // Stage 2 (P2.5, P2.14): the owner is sent the scene as stored; anyone else
    // the copy stripped in the scene worker.
    /if \(ownsDesign\(v\.rec, v\.userId\)\) \{\s*const gz = await repo\.getScene\(id\);/.test(routesSrc) &&
    /out = await strippedScene\(id, v\.rec\.hash\)/.test(routesSrc) &&
    /stripLayers\(task\.gz\)/.test(roofRead('server/src/sceneWorker.ts', 'utf8')) &&
    /const ownsDesign = \(rec: \{ ownerId: string \| null \}, userId: string \| null\): boolean => !!userId && rec\.ownerId === userId;/.test(routesSrc));
  ok('a remix copies the scene without the layers', /copyScene\(id, created\.id, false\)/.test(routesSrc));
  if (fails) throw new Error(`${fails} layer rule(s) broken`);
})();

type LeagueGround = { id: string; clubs: string; seats: number; tol: number };
const leagueGrounds = async (label: string, tag: string, GROUNDS: LeagueGround[], extra?: (i18nSrc: string, fails: string[]) => void, pitchGap = 5): Promise<void> => {
  const cat = await import('../src/core/stadiumCatalog');
  const { baseGroundId } = await import('../src/core/realBlocks');
  const spans = await import('../src/core/standSpans');
  const { curveSampler } = await import('../src/core/venueDetails');
  const { readFileSync: spRead } = await import('node:fs');
  const i18nSrc = (spRead('src/ui/i18n/strings.ts', 'utf8') + spRead('src/ui/i18n/maps.ts', 'utf8') + spRead('src/ui/i18n.ts', 'utf8'));
  const fails: string[] = [];
  const report: string[] = [];
  for (const g of GROUNDS) {
    const e = cat.STADIUM_CATALOG.find((x) => x.id === g.id);
    if (!e) {
      fails.push(`${g.id} is not offered`);
      continue;
    }
    const t = e.template;
    const m = generateSeatMap(t);
    if (Math.abs(m.count - g.seats) / g.seats > g.tol) fails.push(`${g.id}: ${m.count} seats, built to ${g.seats}`);
    if (!new RegExp(`'${baseGroundId(g.id)}': 'stad\\.\\w+'`).test(i18nSrc)) fails.push(`${g.id} has no name to show`);
    if (!e.meta.tags?.includes(tag)) fails.push(`${g.id} is not tagged for the league`);
    // Clear of the pitch, and of each other.
    const grid = new Map<string, number[]>();
    let minPitch = Infinity;
    for (let i = 0; i < m.count; i++) {
      const x = m.pos3[i * 3];
      const z = m.pos3[i * 3 + 2];
      minPitch = Math.min(minPitch, Math.hypot(Math.max(0, Math.abs(x) - 52.5), Math.max(0, Math.abs(z) - 34)));
      const k = `${Math.floor(x / 0.5)},${Math.floor(z / 0.5)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    }
    let clash = 0;
    for (const [k, list] of grid) {
      const [gx, gz] = k.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        for (const j of grid.get(`${gx + dx},${gz + dz}`) ?? []) for (const i of list) {
          if (j <= i) continue;
          if (Math.hypot(m.pos3[j * 3] - m.pos3[i * 3], m.pos3[j * 3 + 2] - m.pos3[i * 3 + 2]) < 0.3 && Math.abs(m.pos3[j * 3 + 1] - m.pos3[i * 3 + 1]) < 1.5) clash++;
        }
      }
    }
    if (minPitch < pitchGap) fails.push(`${g.id}: a seat ${minPitch.toFixed(1)} m from the pitch`);
    if (clash) fails.push(`${g.id}: ${clash} pairs of seats on top of each other`);
    // Nothing in a gap.
    let inGaps = 0;
    const before: number[] = [];
    t.tiers.reduce((n, tr) => (before.push(n), n + tr.rows), 0);
    for (let i = 0; i < m.count; i++) {
      const tr = t.tiers[m.tierOf[i]];
      if (!tr.omit) continue;
      const row = m.rowOf[i] - before[m.tierOf[i]];
      if (spans.inGap(tr, t.plan, row, tr.baseOffset + row * tr.rowDepth, m.pos3[i * 3], m.pos3[i * 3 + 2])) inGaps++;
    }
    if (inGaps) fails.push(`${g.id}: ${inGaps} seats inside its own gaps`);
    // Roofs over heads: every seat under a run has 2 m of headroom.
    let bumped = 0;
    if (t.roofs?.length) {
      const at = curveSampler(t);
      const plan: { x: number; z: number }[] = [];
      for (let q = 0; q < 1024; q++) plan.push(at(q / 1024, 0));
      for (let i = 0; i < m.count; i += 5) {
        const x = m.pos3[i * 3];
        const y = m.pos3[i * 3 + 1];
        const z = m.pos3[i * 3 + 2];
        for (const run of t.roofs) {
          let r: number;
          if (run.straight && run.side) {
            const al = run.side === 'north' || run.side === 'south' ? x : z;
            if (al < (run.from ?? -1e9) || al > (run.to ?? 1e9)) continue;
            r = run.side === 'north' ? z - t.plan.b : run.side === 'south' ? -z - t.plan.b : run.side === 'east' ? x - t.plan.a : -x - t.plan.a;
            if (Math.abs(run.side === 'north' || run.side === 'south' ? z : x) < 1) continue;
          } else {
            const side = spans.sideAt(t.plan, 0, x, z);
            if (run.side && side !== run.side) continue;
            // A side run stops where it says along its side (grounds.ts sideRange).
            if (run.side && (spans.alongOf(side, x, z) < (run.from ?? -1e9) || spans.alongOf(side, x, z) > (run.to ?? 1e9))) continue;
            if (!run.side && (run.omit ?? []).some((gp) => gp.side === side && spans.alongOf(side, x, z) >= gp.from && spans.alongOf(side, x, z) <= gp.to)) continue;
            let best = Infinity;
            for (const p of plan) best = Math.min(best, (p.x - x) ** 2 + (p.z - z) ** 2);
            r = Math.sqrt(best);
          }
          if (r < run.front || r > run.back) continue;
          const f = (r - run.back) / (run.front - run.back);
          const under = run.backY + (run.frontY - run.backY) * f;
          if (under < y + 2) bumped++;
        }
      }
    }
    if (bumped) fails.push(`${g.id}: ${bumped} seats with a roof less than 2 m over them`);
    report.push(`${g.id} ${m.count} (${g.seats})`);
  }
  extra?.(i18nSrc, fails);
  console.log(`${label}: ${GROUNDS.length} home grounds | ${report.join(' | ')}`);
  if (fails.length) throw new Error(`${label} grounds: ${fails.join('; ')}`);
};

// --- The Saudi league's grounds (2026-27) ------------------------------------
// Every club's home ground, built from the satellite picture and photographs
// (see the comments in stadiumCatalog). What can be checked without a picture
// is checked here: each is in the catalogue with its name in both languages,
// holds the seats the published figures say, keeps every seat clear of the
// pitch and of every other seat, has no seat inside a gap it declares, and
// keeps its roofs over its seats' heads.
await (async () => {
  // Home grounds and their clubs, with the seat count each is built to: the
  // official figure, or the one the ground really holds where they differ.
  const GROUNDS: LeagueGround[] = [
    { id: 'alawwal-park-26k-rb', clubs: 'Al-Nassr, Al-Diriyah', seats: 26004, tol: 0.02 },
    // 26,700 announced before the 2024 expansion was built; 22,300 numbered seats in the photographs.
    { id: 'kingdom-arena-26k-rb', clubs: 'Al-Hilal', seats: 22300, tol: 0.02 },
    { id: 'jewel-jeddah-60k-rb', clubs: 'Al-Ittihad, Al-Ahli', seats: 60241, tol: 0.02 },
    { id: 'alfaisal-jeddah-27k', clubs: 'Al-Ahli, Al-Ittihad', seats: 27000, tol: 0.02 },
    { id: 'shg-arena-14k-rb', clubs: 'Al-Shabab', seats: 13537, tol: 0.02 },
    { id: 'pfbf-stadium-22k-rb', clubs: 'Al-Riyadh', seats: 22500, tol: 0.02 },
    // 12,924 by the book, with its boxes; webook's seat map has 10,891 seats,
    // and the corners here are a little tighter than the real ones.
    { id: 'ego-stadium-13k-rb', clubs: 'Al-Ettifaq', seats: 10891, tol: 0.065 },
    // 22,042 by the book; the 2024 drone photograph puts the front row 6 m
    // behind the track, nearer than the first build, and its blocks hold 21,341.
    { id: 'pmbf-stadium-22k-rb', clubs: 'Al-Khaleej', seats: 21341, tol: 0.02 },
    // 11,851 listed, 12,000 numbered at the opening; StadiumDB's 11,000 is what
    // the bowl holds with its two open corners by the main stand.
    { id: 'alfateh-stadium-12k-rb', clubs: 'Al-Fateh', seats: 11000, tol: 0.02 },
    // "About 25,000" by the book; the stands the drone photograph shows (the side
    // opposite the main stand 27 m deep) hold 28,500 at half-metre seats.
    { id: 'buraidah-stadium-25k-rb', clubs: 'Al-Taawoun', seats: 28500, tol: 0.02 },
    // 20,000 by the book; 14,357 at the 2024 Super Cup final, "does not exceed 17,000";
    // its real blocks hold 16,160.
    { id: 'abha-stadium-20k-rb', clubs: 'Abha', seats: 16500, tol: 0.03 },
    // 12,000 by the book; about 15,000 with the movable stand added in 2025.
    { id: 'tabuk-stadium-12k-rb', clubs: 'NEOM', seats: 15000, tol: 0.02 },
    // 8,000 by the book; the drone photographs show a main stand of 15 rows and
    // the two curved terraces, about 4,750 seats.
    { id: 'alhazem-stadium-8k-rb', clubs: 'Al-Hazem, Al-Kholood', seats: 4750, tol: 0.02 },
    // 6,844 for 2026-27, of which 578 are kept empty.
    { id: 'majmaah-stadium-7k-rb', clubs: 'Al-Fayha, Al-Faisaly', seats: 6844, tol: 0.04 },
    // 47,000 by the book. The rows are read off the opening photographs, not
    // counted (24 below, 3 on the box level, 22 above), and the boxes' own
    // seats are not drawn: 44,005. The lower tier is the least sure.
    { id: 'aramco-stadium-47k', clubs: 'Al-Qadsiah', seats: 44000, tol: 0.02 },
    // 12,000 by the book. The stands as the 2025 drone photograph and the
    // mapped outlines have them (a 150 m main stand of 6 + 14 rows, a
    // horseshoe of 8) hold 9,599 at 0.48 m a seat; the seat width is the unknown.
    { id: 'hail-stadium-12k', clubs: 'Al-Tai, Al-Jabalain', seats: 9599, tol: 0.02 },
  ];
  await leagueGrounds('saudi league', 'saudi-pro-league', GROUNDS, (i18nSrc, fails) => {
    // The earlier Al-Awwal is still there for designs saved on it, and named as such.
    if (!/'community-alawwal-park-25k': 'stad\.alAwwalOld'/.test(i18nSrc)) fails.push('the earlier Al-Awwal is not named as the earlier layout');
    if (!/'alfaisal-stadium-27k': 'stad\.alFaisalOld'/.test(i18nSrc)) fails.push('the earlier Al-Faisal is not named as the earlier layout');
  });
})();

// --- Real block layouts (TierSpec.blocks), October 2026 ---------------------
// Every ground used to get its stairs at even perimeter fractions, the same in
// every tier, and its blocks as equal slices of the bowl. A real ground's
// stairs are laid out stand by stand; the band behind a walkway, and the tier
// above, each have their own. Prince Abdullah Al-Faisal is the first ground
// built that way. Checked on the seats themselves, not on the template.
await (async () => {
  const cat = await import('../src/core/stadiumCatalog');
  const bl = await import('../src/core/blocks');
  const { isValidTemplate } = await import('../src/core/customStadiums');
  const { sectionLabeller } = await import('../src/core/seatLocator');
  const fails: string[] = [];
  const t = cat.templateById('alfaisal-jeddah-27k')!;
  const m = generateSeatMap(t);
  const before: number[] = [];
  t.tiers.reduce((n, tr) => (before.push(n), n + tr.rows), 0);
  const rowIn = (i: number): number => m.rowOf[i] - before[m.tierOf[i]];
  const X = (i: number): number => m.pos3[i * 3];
  const Z = (i: number): number => m.pos3[i * 3 + 2];

  /** Seats of one tier row on the stand opposite the main stand (z > 0, |x| < lim), left to right in x. */
  const northRow = (tier: number, row: number, lim = 60): number[] => {
    const out: number[] = [];
    for (let i = 0; i < m.count; i++) if (m.tierOf[i] === tier && rowIn(i) === row && Z(i) > 0 && Math.abs(X(i)) < lim) out.push(i);
    return out.sort((p, q) => X(p) - X(q));
  };
  /** Where a row's gaps are (the middle of each), from the seats: a stair, the tunnel, a vomitory. */
  const gapsOf = (seats: number[]): { at: number; w: number }[] => {
    const out: { at: number; w: number }[] = [];
    for (let k = 1; k < seats.length; k++) {
      const d = X(seats[k]) - X(seats[k - 1]);
      if (d > 0.9) out.push({ at: (X(seats[k]) + X(seats[k - 1])) / 2, w: d });
    }
    return out;
  };
  const near = (list: number[], x: number, tol: number): boolean => list.some((v) => Math.abs(v - x) <= tol);
  // A stairway is square to the plan curve, so out in the rows behind it
  // fans out with the curve: where a north-side station meets a given row.
  const { samplePlanCurve, buildOffsetCurve } = await import('../src/core/planCurve');
  const curve = samplePlanCurve(t.plan.a, t.plan.b, t.plan.exponent);
  const xAt = (tier: number, station: number, row: number): number => {
    const tr = t.tiers[tier];
    const idx = bl.stationIndex(buildOffsetCurve(curve, tr.baseOffset), 'north', station);
    const i = Math.round(idx) % curve.px.length;
    return curve.px[i] + curve.nx[i] * (tr.baseOffset + row * tr.rowDepth);
  };

  // The front band: the players' tunnel on the centre line, 13 m wide, then
  // stairs where the photographs put them, mirrored either side.
  const front = gapsOf(northRow(0, 0));
  const tunnel = front.find((g) => Math.abs(g.at) < 1);
  if (!tunnel || tunnel.w < 12 || tunnel.w > 14.5) fails.push(`the tunnel is not a 13 m gap on the centre line (${JSON.stringify(tunnel)})`);
  const frontStairs = front.filter((g) => g !== tunnel).map((g) => g.at);
  for (const x of [22, 33, 49]) for (const sgn of [-1, 1]) if (!near(frontStairs, sgn * x, 0.6)) fails.push(`no front-band stair at x = ${sgn * x}`);
  // …and the band behind the walkway has its own, with one on the centre line.
  const middle = gapsOf(northRow(0, 12)).map((g) => g.at);
  for (const x of [0, 15, 28, 38.5, 51]) for (const sgn of [-1, 1]) if (!near(middle, xAt(0, sgn * x, 12), 0.4)) fails.push(`no middle-band stair at station ${sgn * x}`);
  // None of the bands' stairs line up, and the upper tier is on a third rhythm.
  const upper = gapsOf(northRow(1, 6)).map((g) => g.at);
  for (const x of frontStairs) if (near(middle, x, 1.5)) fails.push(`a middle-band stair lines up with the front band's at x = ${x.toFixed(1)}`);
  const upperSteps = upper.slice(1).map((x, k) => x - upper[k]).filter((d) => d > 6);
  if (upperSteps.length < 6 || upperSteps.some((d) => Math.abs(d - 12.8) > 1.6)) fails.push(`the upper tier's stairs are not every 12.8 m (${upperSteps.map((d) => d.toFixed(1)).join(', ')})`);
  // The blocks are not all the same: the front band's run 20 to 30 seats.
  const runs: number[] = [];
  const fr = northRow(0, 0, 52);
  let run = 1;
  for (let k = 1; k < fr.length; k++) {
    if (m.sectionOf[fr[k]] === m.sectionOf[fr[k - 1]] && X(fr[k]) - X(fr[k - 1]) < 0.9) run++;
    else (runs.push(run), (run = 1));
  }
  runs.push(run);
  const inner = runs.slice(1, -1);
  if (Math.max(...inner) - Math.min(...inner) < 8) fails.push(`the front band's blocks are all one width (${inner.join(', ')})`);

  // Walkways: tier 0's row 7 is empty all the way round; row 14 everywhere but
  // the main stand, which has seats there.
  let row7 = 0;
  let row14North = 0;
  let row14Main = 0;
  for (let i = 0; i < m.count; i++) {
    if (m.tierOf[i] !== 0) continue;
    if (rowIn(i) === 7) row7++;
    if (rowIn(i) === 14 && Z(i) > 0 && Math.abs(X(i)) < 60) row14North++;
    if (rowIn(i) === 14 && Z(i) < 0 && Math.abs(X(i)) < 40) row14Main++;
  }
  if (row7 || row14North) fails.push(`seats on a walkway (${row7} in row 7, ${row14North} in row 14 opposite the main stand)`);
  if (row14Main < 100) fails.push(`the main stand has no 15th row (${row14Main})`);

  // Vomitories: nothing in the first two rows of the middle band where one
  // comes up, and seats again in the row behind.
  for (const st of [-45, -22.3, 22.3, 45]) {
    const hole = (row: number): boolean => !northRow(0, row).some((i) => Math.abs(X(i) - xAt(0, st, row)) < 0.6);
    if (!hole(8) || !hole(9)) fails.push(`no vomitory at station ${st}`);
    if (hole(10)) fails.push(`the vomitory at station ${st} runs past its rows`);
  }

  // Every block is one tier, one piece; the blocks are numbered 0..n-1; each
  // has its own label.
  const sections = new Map<number, number[]>();
  for (let i = 0; i < m.count; i++) (sections.get(m.sectionOf[i]) ?? sections.set(m.sectionOf[i], []).get(m.sectionOf[i])!).push(i);
  const n = sections.size;
  for (let k = 0; k < n; k++) if (!sections.has(k)) fails.push(`block ${k} is missing from the numbering`);
  for (const [id, seats] of sections) {
    if (new Set(seats.map((i) => m.tierOf[i])).size !== 1) fails.push(`block ${id} spans tiers`);
    const us = [...new Set(seats.map((i) => m.uv[i * 2]))].sort((p, q) => p - q);
    let widest = 0;
    for (let k = 0; k < us.length; k++) widest = Math.max(widest, (k + 1 < us.length ? us[k + 1] : us[0] + 1) - us[k]);
    if (1 - widest > 0.08) fails.push(`block ${id} is in more than one place round the bowl (it spans ${(1 - widest).toFixed(3)} of it)`);
  }
  const label = sectionLabeller(m, t);
  const labels = [...sections.keys()].map(label);
  if (new Set(labels).size !== labels.length) fails.push('two blocks have the same label');
  if (!labels.includes('North 1') || !labels.includes('East upper 1')) fails.push(`labels are not by stand (${labels.slice(0, 4).join(', ')})`);
  if (cat.sectionCount(t) !== n) fails.push(`the panel would say ${cat.sectionCount(t)} sections, the map has ${n}`);

  // A fill still runs across a stair and across a walkway inside the tier,
  // as it always ran across an aisle; it never runs onto the next tier.
  const lastFront = northRow(0, 6, 15).filter((i) => Math.abs(X(i) - 10) < 0.6)[0];
  const up = m.neighbors[lastFront * 4 + 3];
  if (up < 0 || rowIn(up) !== 8) fails.push('a fill stops at the walkway between the front and middle bands');
  // (Along a row u runs from east to west, so on this stand +x is to the seat's left.)
  const besideStair = northRow(0, 0).filter((i) => X(i) < 22 && X(i) > 20.5).pop()!;
  const over = m.neighbors[besideStair * 4];
  if (over < 0 || X(over) < 22) fails.push('a fill stops at a stairway');
  let crossTier = 0;
  for (let i = 0; i < m.count; i++) for (const d of [2, 3]) { const j = m.neighbors[i * 4 + d]; if (j >= 0 && m.tierOf[j] !== m.tierOf[i]) crossTier++; }
  if (crossTier) fails.push(`${crossTier} neighbours across a tier`);
  // Laid out symmetrically, so nearly every seat still has its mirror.
  let mirrored = 0;
  for (let i = 0; i < m.count; i++) if (m.mirrorOf[i] >= 0) mirrored++;
  if (mirrored / m.count < 0.9) fails.push(`only ${((100 * mirrored) / m.count).toFixed(1)}% of seats have a mirror`);

  // The openings the renderer draws: one per opening, each a real quad up the rake.
  const quads = bl.openingQuads(t);
  const declared = t.tiers.reduce((k, tr) => k + (tr.blocks?.openings ?? []).reduce((q, o) => q + o.at.length * (o.mirror ? 2 : 1) - (o.mirror && o.at.includes(0) ? 1 : 0), 0), 0);
  if (quads.length !== declared) fails.push(`${quads.length} openings drawn, ${declared} declared`);
  if (quads.some((q) => q.corners.length !== 4 || !(q.backY > q.frontY))) fails.push('an opening is not a quad up the rake');

  // Positions are what the template says, on a plain test bowl too: stations
  // on the north side are x on its front row, square to the curve.
  const plain: Parameters<typeof generateSeatMap>[0] = {
    id: 'blocks-probe', name: 'probe', version: 1, plan: { a: 80, b: 50, exponent: 3 }, evenRows: true,
    tiers: [{ rows: 10, rowDepth: 0.8, rakeDeg: 25, baseElevation: 1, baseOffset: 0, seatPitch: 0.5, blocks: { width: 1.2, aisles: [{ side: 'north', at: [10, 30], mirror: true }, { side: 'east', at: [0] }] } }],
    aisles: { count: 20, widthMeters: 1.2 }, sectionsPerTier: 20,
  };
  const pm = generateSeatMap(plain);
  const probeGaps: number[] = [];
  const pr: number[] = [];
  for (let i = 0; i < pm.count; i++) if (pm.rowOf[i] === 0 && pm.pos3[i * 3 + 2] > 40 && Math.abs(pm.pos3[i * 3]) < 40) pr.push(i);
  pr.sort((p, q) => pm.pos3[p * 3] - pm.pos3[q * 3]);
  for (let k = 1; k < pr.length; k++) if (pm.pos3[pr[k] * 3] - pm.pos3[pr[k - 1] * 3] > 0.9) probeGaps.push((pm.pos3[pr[k] * 3] + pm.pos3[pr[k - 1] * 3]) / 2);
  if (probeGaps.length !== 4 || [-30, -10, 10, 30].some((x) => !near(probeGaps, x, 0.3))) fails.push(`probe stairs at ${probeGaps.map((x) => x.toFixed(2)).join(', ')}, not ±10 and ±30`);
  if (new Set(pm.sectionOf).size !== 5) fails.push(`the probe bowl has ${new Set(pm.sectionOf).size} blocks, not 5`);

  // A straight tier (four separate stands) in its real blocks: a stairway is
  // the same `along` in every row, a walkway empties a row, the tunnel and a
  // press box empty their rows and stretch, and the blocks take their names.
  const vit = cat.templateById('vitality-11k')!;
  const st: typeof vit = JSON.parse(JSON.stringify(vit));
  st.id = 'blocks-straight-probe';
  st.tiers[0].blocks = {
    width: 1.2,
    aisles: [{ side: 'north', at: [0, 10, 20], mirror: true }, { side: 'south', at: [12], mirror: true }, { side: 'east', at: [0] }],
    walkways: [{ row: 8 }],
    openings: [{ side: 'south', at: [0], width: 6, rows: [0, 4], kind: 'tunnel' }],
    areas: [{ side: 'east', from: -3, to: 3, rows: [10, 15], kind: 'press' }],
    names: [{ side: 'north', first: 101 }, { side: 'north', band: 1, prefix: 'N', first: 201 }],
  };
  const sm = generateSeatMap(st);
  const sb = (st.tiers[0].stands ?? []).find((x) => x.side === 'north')!;
  const sPlan = st.plan;
  const sIn = (i: number, side: 'north' | 'south' | 'east' | 'west'): boolean =>
    side === 'north' ? sm.pos3[i * 3 + 2] > sPlan.b : side === 'south' ? sm.pos3[i * 3 + 2] < -sPlan.b : side === 'east' ? sm.pos3[i * 3] > sPlan.a : sm.pos3[i * 3] < -sPlan.a;
  const rowSeats = (row: number, side: 'north' | 'south' | 'east' | 'west'): number[] => {
    const out: number[] = [];
    for (let i = 0; i < sm.count; i++) if (sm.rowOf[i] === row && sIn(i, side)) out.push(i);
    return out;
  };
  const north3 = rowSeats(3, 'north').map((i) => sm.pos3[i * 3]).sort((p, q) => p - q);
  const sGaps: number[] = [];
  for (let k = 1; k < north3.length; k++) if (north3[k] - north3[k - 1] > 0.9) sGaps.push((north3[k] + north3[k - 1]) / 2);
  const wantGaps = [-20, -10, 0, 10, 20].filter((x) => Math.abs(x) < sb.halfLength - 1);
  if (sGaps.length !== wantGaps.length || wantGaps.some((x) => !near(sGaps, x, 0.3))) fails.push(`straight probe stairs at ${sGaps.map((x) => x.toFixed(2)).join(', ')}, not ${wantGaps.join(', ')}`);
  if ([...sm.rowOf].some((r, i) => r === 8 && sm.tierOf[i] === 0)) fails.push('the straight probe has seats in its walkway row');
  for (let i = 0; i < sm.count; i++) {
    const r = sm.rowOf[i];
    if (sIn(i, 'south') && r <= 4 && Math.abs(sm.pos3[i * 3]) < 3) { fails.push('a seat in the straight probe\'s tunnel'); break; }
    if (sIn(i, 'east') && r >= 10 && r <= 15 && Math.abs(sm.pos3[i * 3 + 2]) < 3) { fails.push('a seat in the straight probe\'s press box'); break; }
  }
  if (!rowSeats(9, 'east').some((i) => Math.abs(sm.pos3[i * 3 + 2]) < 1)) fails.push('the row in front of the press box is empty too');
  const sInfo = bl.sectionInfo(sm, st);
  const named = (n: string): number => {
    const e = [...sInfo].find(([, v]) => v.name === n);
    if (!e) return NaN;
    let x = 0, k = 0;
    for (let i = 0; i < sm.count; i++) if (sm.sectionOf[i] === e[0]) { x += sm.pos3[i * 3]; k++; }
    return x / k;
  };
  // Left to right from the pitch, the north stand runs towards +x.
  if (!(named('101') < named('102') && named('102') < named('103'))) fails.push(`the north stand's front blocks are not named 101, 102, 103 left to right (${named('101')}, ${named('102')}, ${named('103')})`);
  if (!Number.isFinite(named('N201'))) fails.push('the band behind the walkway has no N201');
  if ([...sInfo.values()].some((v) => v.stand === 'north' && v.band === 0 && !v.name)) fails.push('a north front block has no name');
  if (new Set([...sInfo.values()].map((v) => v.label)).size !== sInfo.size) fails.push('two straight-probe blocks share a label');
  // Every block one piece of one stand, one tier and one band.
  for (const [id] of sInfo) {
    const rowsOf = new Set<number>();
    for (let i = 0; i < sm.count; i++) if (sm.sectionOf[i] === id) rowsOf.add(sm.rowOf[i]);
    const rs = [...rowsOf].sort((p, q) => p - q);
    if (rs.some((r, k) => k > 0 && r - rs[k - 1] > 1 && !(rs[k - 1] < 8 && r > 8))) { fails.push(`straight probe block ${id} skips rows`); break; }
    if (rs[0] < 8 && rs[rs.length - 1] > 8) { fails.push(`straight probe block ${id} runs across the walkway`); break; }
  }
  const sq = bl.openingQuads(st);
  if (sq.length !== 1 || Math.abs(Math.abs(sq[0].corners[0][0] - sq[0].corners[1][0]) - 6) > 0.01) fails.push(`the straight probe draws ${sq.length} openings, not its 6 m tunnel`);
  // (Its near-rectangular plan is a shipped ground's, beyond what a user may submit; its blocks are what is checked.)
  if (!bl.validBlocks(JSON.parse(JSON.stringify(st.tiers[0].blocks)), st.tiers[0].rows)) fails.push('the straight probe\'s blocks are not valid');

  // A seat plan's blocks become stations: 20 then 28 seats from a stairway at
  // 0 put the next two stairs 11.2 and 26.4 m along (seats, plus a stair each).
  const fromPlan = bl.stationsFromSeats(0, [20, 28], 0.5, 1.2);
  if (fromPlan.join() !== '11.2,26.4') fails.push(`stationsFromSeats gave ${fromPlan.join(', ')}`);
  if (bl.stationsFromSeats(0, [20], 0.5, 1.2, -1).join() !== '-11.2') fails.push('stationsFromSeats ignores its direction');

  // A layout from a user is held to bounds before the server places seats by it.
  const json = (): Record<string, unknown> => JSON.parse(JSON.stringify(t)) as Record<string, unknown>;
  const tiersOf = (o: Record<string, unknown>): Record<string, Record<string, unknown[]>>[] => o.tiers as Record<string, Record<string, unknown[]>>[];
  if (!isValidTemplate(json())) fails.push('Al-Faisal is not a valid template');
  const bad: [string, (o: Record<string, unknown>) => void][] = [
    ['too many stairs', (o) => ((tiersOf(o)[0].blocks.aisles[0] as Record<string, unknown>).at = Array(401).fill(1))],
    ['no evenRows', (o) => delete o.evenRows],
    ['a walkway off the tier', (o) => ((tiersOf(o)[0].blocks.walkways[0] as Record<string, unknown>).row = 99)],
    ['a station that is not a number', (o) => ((tiersOf(o)[0].blocks.aisles[0] as Record<string, unknown>).at = [NaN])],
    ['an opening with no width', (o) => delete (tiersOf(o)[0].blocks.openings[0] as Record<string, unknown>).width],
    ['blocks on a straight tier with no stands', (o) => ((tiersOf(o)[0] as Record<string, unknown>).straight = true)],
    ['a seat-free area of no known kind', (o) => ((tiersOf(o)[0].blocks as Record<string, unknown>).areas = [{ side: 'north', from: 0, to: 2, rows: [0, 1], kind: 'bar' }])],
    ['a block name too long', (o) => ((tiersOf(o)[0].blocks as Record<string, unknown>).names = [{ side: 'north', names: ['x'.repeat(60)] }])],
    ['a numbered name with no first number', (o) => ((tiersOf(o)[0].blocks as Record<string, unknown>).names = [{ side: 'north', prefix: 'N' }])],
  ];
  for (const [what, spoil] of bad) {
    const o = json();
    spoil(o);
    if (isValidTemplate(o)) fails.push(`a template with ${what} is accepted`);
  }

  console.log(`real blocks: Al-Faisal ${m.count} seats in ${n} blocks | front band stairs ${frontStairs.map((x) => x.toFixed(1)).join(' ')} | middle ${middle.map((x) => x.toFixed(1)).join(' ')} | upper every ${upperSteps.map((d) => d.toFixed(1)).join('/')} m | ${quads.length} openings`);
  if (fails.length) throw new Error(`real blocks: ${fails.join('; ')}`);
})();

// --- Every ground in its real blocks ------------------------------------------
// The same checks on every ground laid out in its real blocks (and every one
// rebuilt that way later), on the seats themselves: each block is one piece
// of one tier and one band, with a label of its own; none is a sliver left
// between a stairway and the end of a stand; no block's front row is wider
// than the rule-book allows between two stairs (28 seats, FIFA 2022 §5.2.1 and
// the Green Guide §12.15, with a little slack for rounding); every opening the
// template declares is drawn; every earlier layout is kept, byte-identical,
// and points at its replacement.
await (async () => {
  const cat = await import('../src/core/stadiumCatalog');
  const bl = await import('../src/core/blocks');
  const fails: string[] = [];
  const lines: string[] = [];
  // Al-Faisal shipped with two slivers at the ends of its upper tier, where it
  // stops short of the main stand; it is kept as it shipped (FROZEN).
  const SLIVER_OK = new Set(['alfaisal-jeddah-27k']);
  // Two grounds really are wider than the rule-book, as measured: Buraidah's
  // 1983 front band along the side opposite the main stand, and SHG Arena's
  // long sides, whose painted block names put nine blocks in 144 m.
  // Measured: Buraidah's 1983 front band, SHG's painted blocks, Al-Hazem's
  // terraces (a stair every 18 m) and EGO's main stand (webook's 36-seat rows).
  // Al-Zawraa's stands are cut only at the gates and every block is 43
  // seats across (counted on the ultras' photographs, November 2026).
  // Al-Shaab's horseshoe has one stairway per gate and nothing between: 13
  // gates 25.2 m apart (58 seats between stairways at 0.4 m), each stairway
  // stepping round its box, and past the last gate a tail of up to 37 m with
  // no stairway of its own.
  const WIDE_OK: Record<string, number> = { 'buraidah-stadium-25k-rb': 33, 'shg-arena-14k-rb': 38, 'alhazem-stadium-8k-rb': 41, 'ego-stadium-13k-rb': 36, 'al-zawraa-15k': 44, 'al-shaab-36k': 96 };
  for (const e of cat.STADIUM_CATALOG) {
    const t = e.template;
    if (!bl.hasBlocks(t)) continue;
    const m = generateSeatMap(t);
    const info = bl.sectionInfo(m, t);
    const before: number[] = [];
    t.tiers.reduce((n, tr) => (before.push(n), n + tr.rows), 0);
    const byBlock = new Map<number, number[]>();
    for (let i = 0; i < m.count; i++) {
      const a = byBlock.get(m.sectionOf[i]);
      if (a) a.push(i);
      else byBlock.set(m.sectionOf[i], [i]);
    }
    let widest = 0;
    let smallest = Infinity;
    for (const [id, seats] of byBlock) {
      const tiersOf = new Set(seats.map((i) => m.tierOf[i]));
      if (tiersOf.size !== 1) fails.push(`${e.id}: block ${info.get(id)?.label} spans tiers`);
      const rows = [...new Set(seats.map((i) => m.rowOf[i]))].sort((p, q) => p - q);
      if (rows.some((r, k) => k > 0 && r - rows[k - 1] > 2)) fails.push(`${e.id}: block ${info.get(id)?.label} skips rows ${rows.join(',')}`);
      const front = seats.filter((i) => m.rowOf[i] === rows[0]).length;
      widest = Math.max(widest, front);
      if (front > (WIDE_OK[e.id] ?? 32)) fails.push(`${e.id}: block ${info.get(id)?.label} is ${front} seats across its front row`);
      smallest = Math.min(smallest, seats.length);
      if (seats.length < 12 && !SLIVER_OK.has(e.id)) fails.push(`${e.id}: block ${info.get(id)?.label} is a sliver of ${seats.length} seats`);
    }
    const labels = [...info.values()].map((v) => v.label);
    if (new Set(labels).size !== labels.length) fails.push(`${e.id}: two blocks share a label`);
    const named = [...info.values()].filter((v) => v.name).map((v) => v.name!);
    if (new Set(named).size !== named.length) fails.push(`${e.id}: two blocks share a real name`);
    const quads = bl.openingQuads(t);
    if (quads.some((q) => q.corners.length !== 4 || !(q.backY > q.frontY))) fails.push(`${e.id}: an opening is not a quad up the rake`);
    const legacy = cat.LEGACY_STADIUMS.filter((l) => l.meta.supersededBy === e.id);
    for (const l of legacy) if (cat.STADIUM_CATALOG.some((c) => c.id === l.id)) fails.push(`${e.id}: its earlier layout ${l.id} is still offered`);
    lines.push(`${e.id} ${m.count}/${info.size} blocks, widest front ${widest}, smallest ${smallest}, ${named.length} named, ${quads.length} openings`);
  }
  console.log(`real blocks, every ground: ${lines.join(' | ')}`);
  if (fails.length) throw new Error(`real blocks, every ground: ${fails.join('; ')}`);
})();

// --- The Premier League's grounds (2026-27) ---------------------------------
// All twenty, built from satellite pictures, OpenStreetMap footprints and
// photographs (see the comments in premierLeague.ts), each to its published
// capacity, with the same checks as the Saudi grounds.
await leagueGrounds('premier league', 'premier-league', [
  { id: 'anfield-61k', clubs: "Liverpool", seats: 61276, tol: 0.025 },
  { id: 'old-trafford-74k', clubs: "Manchester United", seats: 74158, tol: 0.025 },
  { id: 'etihad-61k', clubs: "Manchester City", seats: 61470, tol: 0.025 },
  { id: 'emirates-60k', clubs: "Arsenal", seats: 60704, tol: 0.025 },
  { id: 'tottenham-62k', clubs: "Tottenham Hotspur", seats: 62850, tol: 0.025 },
  { id: 'stamford-bridge-40k', clubs: "Chelsea", seats: 40044, tol: 0.025 },
  { id: 'craven-cottage-29k', clubs: "Fulham", seats: 28107, tol: 0.025 },
  { id: 'selhurst-park-25k', clubs: "Crystal Palace", seats: 25194, tol: 0.025 },
  { id: 'brentford-17k', clubs: "Brentford", seats: 17250, tol: 0.025 },
  { id: 'amex-32k', clubs: "Brighton & Hove Albion", seats: 32176, tol: 0.025 },
  { id: 'vitality-11k', clubs: "Bournemouth", seats: 11307, tol: 0.025 },
  { id: 'villa-park-37k', clubs: "Aston Villa", seats: 36887, tol: 0.025 },
  { id: 'st-james-park-52k', clubs: "Newcastle United", seats: 52719, tol: 0.025 },
  { id: 'stadium-of-light-48k', clubs: "Sunderland", seats: 48095, tol: 0.025 },
  { id: 'elland-road-37k', clubs: "Leeds United", seats: 37645, tol: 0.025 },
  { id: 'city-ground-31k', clubs: "Nottingham Forest", seats: 31212, tol: 0.025 },
  { id: 'cbs-arena-32k', clubs: "Coventry City", seats: 32609, tol: 0.025 },
  { id: 'mkm-25k', clubs: "Hull City", seats: 24983, tol: 0.025 },
  { id: 'portman-road-30k', clubs: "Ipswich Town", seats: 30056, tol: 0.025 },
  { id: 'hill-dickinson-52k', clubs: "Everton", seats: 52769, tol: 0.025 },
// English grounds sit closer to the touchline than the Saudi ones: 3 m.
], undefined, 3);

// --- LaLiga's grounds (2026-27) ---------------------------------------------
// All twenty, built from satellite pictures, OpenStreetMap footprints and
// photographs (see the comments in laLiga.ts), each to its published capacity,
// with the same checks. Three are building sites this season: their unseated
// concrete (`building` tiers) holds no seats, so is not counted.
await leagueGrounds('laliga', 'laliga', [
  { id: 'mendizorrotza-20k', clubs: 'Deportivo Alavés', seats: 19840, tol: 0.025 },
  { id: 'san-mames-53k', clubs: 'Athletic Club', seats: 53331, tol: 0.025 },
  { id: 'metropolitano-71k', clubs: 'Atlético de Madrid', seats: 70813, tol: 0.025 },
  { id: 'camp-nou-63k', clubs: 'FC Barcelona', seats: 62652, tol: 0.025 },
  { id: 'balaidos-24k', clubs: 'RC Celta', seats: 23700, tol: 0.025 },
  { id: 'riazor-33k', clubs: 'RC Deportivo', seats: 32660, tol: 0.025 },
  { id: 'martinez-valero-31k', clubs: 'Elche CF', seats: 31388, tol: 0.025 },
  { id: 'cornella-38k', clubs: 'RCD Espanyol', seats: 37776, tol: 0.025 },
  // Mid-rebuild: about 11,000 while the main stand's upper tier is down.
  { id: 'coliseum-11k', clubs: 'Getafe CF', seats: 11000, tol: 0.03 },
  { id: 'ciutat-de-valencia-26k', clubs: 'Levante UD', seats: 26354, tol: 0.025 },
  { id: 'la-rosaleda-30k', clubs: 'Málaga CF', seats: 30044, tol: 0.025 },
  { id: 'el-sadar-24k', clubs: 'CA Osasuna', seats: 23576, tol: 0.025 },
  { id: 'el-sardinero-22k', clubs: 'Real Racing Club', seats: 22308, tol: 0.025 },
  { id: 'vallecas-15k', clubs: 'Rayo Vallecano', seats: 14708, tol: 0.025 },
  { id: 'la-cartuja-69k', clubs: 'Real Betis', seats: 68887, tol: 0.025 },
  { id: 'bernabeu-83k', clubs: 'Real Madrid', seats: 83186, tol: 0.025 },
  { id: 'anoeta-42k', clubs: 'Real Sociedad', seats: 42247, tol: 0.025 },
  { id: 'sanchez-pizjuan-44k', clubs: 'Sevilla FC', seats: 43883, tol: 0.025 },
  { id: 'mestalla-49k', clubs: 'Valencia CF', seats: 49430, tol: 0.025 },
  { id: 'la-ceramica-23k', clubs: 'Villarreal CF', seats: 23008, tol: 0.025 },
], (_i18n, fails) => {
  // A building tier is concrete only, after every seated tier, and holds no seat.
  for (const e of LA_LIGA) {
    const t = e.template;
    const firstBuilt = t.tiers.findIndex((x) => x.building);
    if (firstBuilt >= 0 && t.tiers.slice(firstBuilt).some((x) => !x.building)) fails.push(`${e.id}: a seated tier after a building tier`);
    const m = generateSeatMap(t);
    for (let i = 0; i < m.count; i++) if (t.tiers[m.tierOf[i]]?.building) { fails.push(`${e.id}: a seat on a building tier`); break; }
  }
  if (!LA_LIGA.some((e) => e.template.tiers.some((x) => x.building))) fails.push('no ground is a building site');
// The pitch is clear of every seat by 3 m, as in England.
}, 3);

// --- The ultras' grounds of five more countries (2026-27) -------------------
// France, Turkey, Morocco, Algeria and Thailand: the grounds with the loudest
// supporters' groups, built from OpenStreetMap footprints, satellite pictures
// and photographs (see the comments in ligue1.ts, superLig.ts, botola.ts,
// algeriaLigue1.ts and thaiLeague.ts), each to its published capacity and in
// its real blocks from the start, with the same checks as the other leagues.
await leagueGrounds('ligue 1', 'ligue-1', [
  { id: 'velodrome-67k', clubs: 'Olympique de Marseille', seats: 67394, tol: 0.025 },
  { id: 'parc-des-princes-48k', clubs: 'Paris Saint-Germain', seats: 47929, tol: 0.025 },
  { id: 'bollaert-38k', clubs: 'RC Lens', seats: 38223, tol: 0.025 },
  { id: 'groupama-stadium-59k', clubs: 'Olympique Lyonnais', seats: 59186, tol: 0.025 },
  { id: 'pierre-mauroy-50k', clubs: 'LOSC Lille', seats: 50186, tol: 0.025 },
  { id: 'roazhon-park-30k', clubs: 'Stade Rennais', seats: 29778, tol: 0.025 },
], undefined, 3);
await leagueGrounds('super lig', 'super-lig', [
  { id: 'rams-park-53k', clubs: 'Galatasaray', seats: 53387, tol: 0.025 },
  { id: 'sukru-saracoglu-47k', clubs: 'Fenerbahçe', seats: 47430, tol: 0.025 },
  { id: 'tupras-stadyumu-42k', clubs: 'Beşiktaş', seats: 42684, tol: 0.025 },
  { id: 'papara-park-41k', clubs: 'Trabzonspor', seats: 41061, tol: 0.025 },
  { id: 'gursel-aksel-23k', clubs: 'Göztepe', seats: 23376, tol: 0.025 },
], undefined, 3);
await leagueGrounds('botola', 'botola', [
  { id: 'mohammed-v-45k', clubs: 'Raja CA, Wydad AC', seats: 45891, tol: 0.025 },
  { id: 'moulay-abdellah-69k', clubs: 'AS FAR', seats: 68700, tol: 0.025 },
  { id: 'grand-stade-tanger-75k', clubs: 'IR Tanger', seats: 75500, tol: 0.025 },
  { id: 'fes-stadium-35k', clubs: 'MAS Fès', seats: 35468, tol: 0.025 },
], undefined, 3);
await leagueGrounds('algeria ligue 1', 'algeria-ligue-1', [
  { id: 'stade-5-juillet-64k', clubs: 'USM Alger', seats: 64000, tol: 0.025 },
  { id: 'hocine-ait-ahmed-51k', clubs: 'JS Kabylie', seats: 50766, tol: 0.025 },
  { id: 'miloud-hadefi-40k', clubs: 'MC Oran', seats: 40143, tol: 0.025 },
  { id: 'nelson-mandela-41k', clubs: 'CR Belouizdad', seats: 40784, tol: 0.025 },
  { id: 'ali-la-pointe-40k', clubs: 'MC Alger', seats: 40000, tol: 0.025 },
], undefined, 3);
// PAT Stadium's stands hold 12,308; the league's licence admits about 6,250.
await leagueGrounds('thai league', 'thai-league', [
  { id: 'chang-arena-33k', clubs: 'Buriram United', seats: 32600, tol: 0.025 },
  { id: 'pat-stadium-12k', clubs: 'Port FC', seats: 12308, tol: 0.025 },
  { id: 'thunderdome-15k', clubs: 'Muangthong United', seats: 15000, tol: 0.025 },
], undefined, 3);
await leagueGrounds('iraq stars league', 'iraq-stars-league', [
  // Published 15,443; the stands as the ultras photographed them hold about
  // 19,600 - 43 seats to a block, seven blocks a side and five an end, 27
  // rows on the sides (counted on the Z stand) and 15 on the ends, plus the
  // main stand's gallery - and the ground is laid to the photographs, not to
  // the figure. The main stand and the ends are the least photographed; if
  // they turn out smaller, this comes down with them.
  { id: 'al-zawraa-15k', clubs: 'Al-Zawraa SC', seats: 19600, tol: 0.025 },
  // Published 35,700 (the 2010 all-seater's 34,200 plus the 1,500 added in
  // 2023). 13 gates round the horseshoe, a crescent 42 rows (28 m) deep
  // opposite the main stand, 30 rows (20 m) behind the goals as the 3D model
  // and the mapped outline both have it, narrowing to a thin tail
  // (TierSpec.rim), and a 21-row main stand. The seat width cannot be
  // counted at the photographs' resolution, so with the stand's size now
  // fixed by the model and the map it is solved from the figure: 0.40 m in
  // the horseshoe gives 36,059, 1.0% over (0.45 m gave 32,600; Al-Zawraa's
  // seats, counted, are 0.36 m). A close-up of one block would confirm it.
  { id: 'al-shaab-36k', clubs: 'Iraq national team, Baghdad derbies', seats: 35700, tol: 0.025 },
], undefined, 3);

// --- The real grounds' neighbourhoods (OpenStreetMap, October 2026) ----------
// Each Saudi ground with a site has its file, built for it, credited to
// OpenStreetMap (ODbL), with roads and buildings in it and none of them
// standing inside the ground's own footprint; and Match Day shows the credit.
await (async () => {
  const cat = await import('../src/core/stadiumCatalog');
  const { baseGroundId } = await import('../src/core/realBlocks');
  const { readFileSync: stRead, existsSync: stExists } = await import('node:fs');
  const fails: string[] = [];
  const report: string[] = [];
  const keys = new Set<string>();
  for (const e of cat.STADIUM_CATALOG) {
    const t = e.template;
    if (!t.site) continue;
    const key = t.site.key;
    if (keys.has(key)) fails.push(`${t.id}: site ${key} used twice`);
    keys.add(key);
    const file = `src/render/simulator/sites/${key}.json`;
    if (!stExists(file)) {
      fails.push(`${t.id}: no ${file}`);
      continue;
    }
    const d = JSON.parse(stRead(file, 'utf8'));
    // A ground rebuilt in its real blocks keeps its neighbourhood: the file names the ground it was built for.
    if (d.key !== key || (d.template !== t.id && d.template !== baseGroundId(t.id))) fails.push(`${key}: built for ${d.template}, not ${t.id}`);
    if (!/OpenStreetMap/.test(d.attribution ?? '')) fails.push(`${key}: no OpenStreetMap credit`);
    if (!d.roads?.length || !d.bld?.length) fails.push(`${key}: ${d.roads?.length ?? 0} roads, ${d.bld?.length ?? 0} buildings`);
    let reach = 0;
    for (const tr of t.tiers) reach = Math.max(reach, (tr.baseOffset ?? 0) + tr.rows * tr.rowDepth);
    const A = t.plan.a + reach;
    const B = t.plan.b + reach;
    const pp = Math.max(2, Math.min(t.plan.exponent, 8));
    let inside = 0;
    for (const b of d.bld as number[][])
      for (let i = 2; i + 1 < b.length; i += 2) if (Math.abs(b[i] / 10 / A) ** pp + Math.abs(b[i + 1] / 10 / B) ** pp < 1) inside++;
    if (inside) fails.push(`${key}: ${inside} building corners inside the stands`);
    report.push(`${key} ${d.roads.length}r/${d.bld.length}b`);
  }
  if (keys.size < 14) fails.push(`only ${keys.size} grounds have a neighbourhood`);
  const ov = stRead('src/render/simulator/overlay.ts', 'utf8');
  if (!/mds-osm/.test(ov) || !/OSM_ATTRIBUTION/.test(ov)) fails.push('Match Day does not credit OpenStreetMap');
  console.log(`neighbourhoods: ${keys.size} grounds | ${report.join(' | ')}`);
  if (fails.length) throw new Error(`neighbourhoods: ${fails.join('; ')}`);
})();

// --- The Stadium view's seats (October 2026) --------------------------------
// The editor's 3D view is the real stadium: a chair on every seat in the
// ground's own colour, the tifo's cards held up above them. So every ground —
// real or one of the ten made-up ones — has seat colours of its own (a
// seatLook, or the scheme Match Day sets by hand for the Jewel, Kingdom Arena
// and the legacy grounds), and every chair faces the pitch.
await (async () => {
  const cat = await import('../src/core/stadiumCatalog');
  const { emptySeatColours } = await import('../src/render/seatColours');
  const { baseGroundId } = await import('../src/core/realBlocks');
  const { seatFacing, buildChairs } = await import('../src/render/seatChairs');
  const HAND = new Set(['jewel-jeddah-60k', 'kingdom-arena-26k', 'community-jewel-jeddah-62k', 'community-alawwal-park-25k', 'community-kingdom-arena-28k']);
  const FALLBACK = new Set(['3d424a', '434851', '393e45', '4a5059']);
  const fails: string[] = [];
  let grounds = 0;
  let worstFacing = '';
  let worstShare = 1;
  for (const e of [...cat.STADIUM_CATALOG, ...cat.LEGACY_STADIUMS]) {
    const t = e.template;
    grounds++;
    if (!t.seatLook && !HAND.has(t.id) && !HAND.has(baseGroundId(t.id))) fails.push(`${t.id}: no seat colours of its own`);
    const m = generateSeatMap(t);
    const rgb = emptySeatColours(t, m);
    let fallback = 0;
    for (let i = 0; i < m.count; i++) {
      const hex = ((rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2]).toString(16).padStart(6, '0');
      if (FALLBACK.has(hex)) fallback++;
    }
    if (fallback > m.count * 0.5) fails.push(`${t.id}: ${fallback} seats in the no-colour fallback`);
    // Facing: a unit vector, within 60 degrees of the way to the nearest point of the pitch.
    const f = seatFacing(m);
    let off = 0;
    for (let i = 0; i < m.count; i++) {
      const fx = f[i * 2];
      const fz = f[i * 2 + 1];
      if (Math.abs(Math.hypot(fx, fz) - 1) > 1e-3) { fails.push(`${t.id}: seat ${i} faces nowhere`); break; }
      const x = m.pos3[i * 3];
      const z = m.pos3[i * 3 + 2];
      const dx = Math.max(-52.5, Math.min(52.5, x)) - x;
      const dz = Math.max(-34, Math.min(34, z)) - z;
      const d = Math.hypot(dx, dz) || 1;
      if ((fx * dx + fz * dz) / d < Math.cos(Math.PI / 3)) off++;
    }
    const share = 1 - off / m.count;
    if (share < worstShare) { worstShare = share; worstFacing = t.id; }
    if (share < 0.97) fails.push(`${t.id}: only ${(share * 100).toFixed(1)}% of seats face the pitch`);
  }
  // The chairs themselves: one per seat, 4 triangles (2 on the low tier), in
  // 16-bit index chunks.
  const m = generateSeatMap(DEFAULT_TEMPLATE);
  const rgb = emptySeatColours(DEFAULT_TEMPLATE, m);
  const f = seatFacing(m);
  for (const detail of ['full', 'low'] as const) {
    const c = buildChairs(m, rgb, f, { detail });
    const per = detail === 'full' ? 4 : 2;
    if (c.triangles !== m.count * per) fails.push(`chairs (${detail}): ${c.triangles} triangles for ${m.count} seats`);
    let big = 0;
    c.object.traverse((o) => {
      const g = (o as unknown as { geometry?: { index?: { array: ArrayLike<number> } } }).geometry;
      if (g?.index && !(g.index.array instanceof Uint16Array)) big++;
    });
    if (big) fails.push(`chairs (${detail}): ${big} chunks need 32-bit indices`);
    c.dispose();
  }
  console.log(`stadium view seats: ${grounds} grounds with their own colours | worst facing ${worstFacing} ${(worstShare * 100).toFixed(1)}%`);
  if (fails.length) throw new Error(`stadium view seats: ${fails.join('; ')}`);
})();

// --- Big screens clear of the seats (October 2026) -------------------------
// Osamah's report: EGO's and Tabuk's screens stood in the stands. A screen
// placed by perimeter share (centerU) lands where that share of the plan
// curve is, which on a ground longer than it is wide is not the corner:
// u = 0.375 is well along a side, so every "corner" screen placed that way
// stood in a side stand's front rows (Anfield, Stamford Bridge, Villa Park,
// Elland Road, Portman Road, Balaídos and more). A screen in a corner now
// gives its plan position (`at`), and every screen of every ground, the
// earlier layouts too, is held here to what core/screens.ts says the renderer
// draws:
//   - no seat under its footprint (its picture, frame and the metre behind
//     them): a screen on a frame stands on legs to the ground, and a hung one
//     keeps 2 m over the heads under it;
//   - the stands hide no more than a quarter of its picture from the centre spot;
//   - a corner screen's centerU names the share of the perimeter it is nearest.
await (async () => {
  const cat = await import('../src/core/stadiumCatalog');
  const { screenPlacements, screenClearance, nearestU } = await import('../src/core/screens');
  const fails: string[] = [];
  let screens = 0;
  let grounds = 0;
  let closest = { id: '', d: Infinity };
  for (const e of [...cat.STADIUM_CATALOG, ...cat.LEGACY_STADIUMS]) {
    const t = e.template;
    const placed = screenPlacements(t);
    if (!placed.length) continue;
    grounds++;
    const m = generateSeatMap(t);
    for (const [k, p] of placed.entries()) {
      screens++;
      const c = screenClearance(t, m, p);
      if (c.clash) fails.push(`${t.id} screen ${k}: ${c.clash} seats under it`);
      if (c.hidden > 0.25) fails.push(`${t.id} screen ${k}: ${(c.hidden * 100).toFixed(0)}% hidden from the centre spot`);
      if (p.kind === 'post' && c.nearest < closest.d) closest = { id: `${t.id} #${k}`, d: c.nearest };
      // Nor through a floodlight mast (a corner screen shares its corner with one).
      const L = t.lighting?.masts?.at ?? [];
      const masts = L.length >= 4 ? L : L.flatMap(([x, z]) => [[x, z], [-x, z], [x, -z], [-x, -z]] as [number, number][]);
      for (const [mx, mz] of masts) {
        const along = (mx - p.x) * Math.cos(p.ry) - (mz - p.z) * Math.sin(p.ry);
        const across = (mx - p.x) * Math.sin(p.ry) + (mz - p.z) * Math.cos(p.ry);
        if (Math.abs(along) < p.w / 2 + 1 && across > -1.5 && across < 0.8) fails.push(`${t.id} screen ${k}: a floodlight mast at (${mx}, ${mz}) stands in it`);
      }
      if (p.spec.at) {
        const u = nearestU(t, p.x, p.z);
        const du = Math.abs(((u - p.spec.centerU + 1.5) % 1) - 0.5);
        if (du > 0.01) fails.push(`${t.id} screen ${k}: centerU ${p.spec.centerU} but it stands at u ${u.toFixed(3)}`);
      }
    }
  }
  // The check itself: EGO's screen as it was reported stands in the main stand.
  const ego = cat.templateById('ego-stadium-13k-rb')!;
  const was = { ...ego, details: { ...ego.details, screens: [{ centerU: 0.885, widthM: 8.5, heightM: 4.5, post: { offset: 13, y: 10 } }] } };
  if (!screenClearance(was, generateSeatMap(ego), screenPlacements(was)[0]).clash) fails.push('the check no longer sees the screen EGO had in its main stand');
  console.log(`big screens: ${screens} on ${grounds} grounds, none over a seat or hidden by a stand | the closest on a frame stands ${closest.d.toFixed(1)} m from a seat (${closest.id})`);
  if (fails.length) throw new Error(`big screens: ${fails.join('; ')}`);
})();

// ---------------------------------------------------------------------------
// Performance plan, phase 1 (October 2026): what the editor now keeps instead
// of recomputing. The per-colour seat counts follow every kind of change (P1.2);
// the 3D views send only the runs of seats that changed (P1.4); the seat-map
// worker is handed the template itself and must build the very same seats
// from its copy (P1.16).
await (async () => {
  const fails: string[] = [];
  const { DesignStore: DST } = await import('../src/core/design');
  const { seatRuns, SeatUploads } = await import('../src/render/seatUploads');
  const cat = await import('../src/core/stadiumCatalog');
  // -- P1.2: counts kept as seats change equal a fresh count, after anything --
  {
    const m = generateSeatMap(DEFAULT_TEMPLATE);
    const s = new DST(m, ['#262a33', '#1c5fd9', '#f2f1ec', '#e8b73a', '#c0392b']);
    const fresh = (): number[] => { const c = new Array(256).fill(0); for (const v of s.cells) c[v]++; return c; };
    const same = (what: string): void => {
      const kept = s.colorCounts();
      const want = fresh();
      for (let k = 0; k < 256; k++) if (kept[k] !== want[k]) { fails.push(`colour counts after ${what}: index ${k} says ${kept[k]}, the seats say ${want[k]}`); return; }
    };
    let seed = 7;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    same('nothing');
    for (let round = 0; round < 40; round++) {
      // A stroke, flushed the way the editor flushes it.
      s.beginStroke();
      const dirty: number[] = [];
      const at = rnd(m.count);
      for (let k = 0; k < 400; k++) { const i = (at + k * 3) % m.count; if (s.paint(i, 1 + rnd(4))) dirty.push(i); }
      if (round % 3) s.flush(dirty);
      s.commitStroke();
      same(`stroke ${round}`);
      // A panel that paints and never notifies (the orientation buttons do).
      if (round % 7 === 0) {
        s.beginStroke();
        for (let i = 0; i < m.count; i += 5) s.paint(i, rnd(5));
        s.commitStroke();
        same(`an unflushed whole-ground stroke ${round}`);
      }
      if (round % 5 === 0) { s.undo(); same(`undo ${round}`); s.redo(); same(`redo ${round}`); }
      if (round % 9 === 0) {
        s.beginStroke();
        for (let k = 0; k < 50; k++) s.paint((at + k) % m.count, 2);
        s.cancelStroke();
        same(`a cancelled stroke ${round}`);
      }
    }
    s.transform((i) => (i % 3) + 1); same('a pattern');
    s.fillAll(2); same('fill all');
    s.remapToPalette(['#262a33', '#f2f1ec', '#1c5fd9']); same('a remap');
    const lock = new Uint8Array(m.count); for (let i = 0; i < m.count; i += 11) lock[i] = 1;
    s.setLockedSeats(lock); same('locked seats');
    s.loadCells(new Uint8Array(m.count).fill(1)); same('a loaded design');
    s.setBase(new Uint8Array(m.count).fill(2)); same('a new paint layer');
  }
  // -- P1.4: runs cover exactly the changed seats --
  {
    let seed = 3;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let t = 0; t < 200; t++) {
      const idx = Array.from({ length: 1 + rnd(300) }, () => rnd(5000));
      const runs = seatRuns(idx);
      const covered = new Set<number>();
      for (let k = 0; k < runs.length; k += 2) {
        if (k && runs[k] <= runs[k - 1]) fails.push(`seat runs overlap or are out of order: ${runs.slice(k - 2, k + 2)}`);
        for (let i = runs[k]; i < runs[k + 1]; i++) covered.add(i);
      }
      if (!idx.every((i) => covered.has(i))) fails.push('a changed seat fell outside every run');
    }
    // A target is sent whole until it has been uploaded, and again after a whole recolour.
    const ranges: { start: number; count: number }[] = [];
    const target = { updateRanges: ranges, addUpdateRange: (start: number, count: number) => void ranges.push({ start, count }), clearUpdateRanges: () => void (ranges.length = 0) };
    const u = new SeatUploads(target, 3);
    u.changed(seatRuns([5, 6, 7]));
    if (ranges.length) fails.push('a target never uploaded was sent in part');
    u.uploaded();
    u.changed(seatRuns([5, 6, 7, 40]));
    if (JSON.stringify(ranges) !== JSON.stringify([{ start: 15, count: 9 }, { start: 120, count: 3 }])) fails.push(`colour ranges: ${JSON.stringify(ranges)}`);
    u.all();
    if (ranges.length) fails.push('a whole recolour kept its partial ranges');
    u.changed(seatRuns([1]));
    if (ranges.length) fails.push('ranges were added on top of a pending whole upload');
    // A texture range never runs onto the next row (three sends one row per range).
    const tr: { start: number; count: number }[] = [];
    const tex = new SeatUploads({ updateRanges: tr, addUpdateRange: (start, count) => void tr.push({ start, count }), clearUpdateRanges: () => void (tr.length = 0) }, 1, 1024);
    tex.uploaded();
    tex.changed(seatRuns([1020, 1021, 1022, 1023, 1024, 1025]));
    if (JSON.stringify(tr) !== JSON.stringify([{ start: 1020 * 4, count: 16 }, { start: 1024 * 4, count: 8 }])) fails.push(`texture ranges: ${JSON.stringify(tr)}`);
  }
  // -- P1.16: every shipped ground survives the copy to the worker, seat for seat --
  {
    const all = cat.shippedTemplates();
    for (const t of all) {
      try { structuredClone(t); } catch (e) { fails.push(`${t.id} cannot be posted to the worker: ${(e as Error).message}`); }
      if (!cat.isShippedTemplate(t)) fails.push(`${t.id} is shipped but not recognised as shipped`);
    }
    if (cat.isShippedTemplate(structuredClone(all[0]))) fails.push('a copy of a shipped template passed as the shipped one');
    const sample = ['bernabeu-83k', 'jewel-jeddah-60k-rb', DEFAULT_TEMPLATE.id, all[all.length - 1].id].map((id) => cat.templateById(id)).filter((t) => !!t);
    for (const t of sample) {
      const a = generateSeatMap(t!);
      const b = generateSeatMap(structuredClone(t!));
      const keys = ['xy', 'uv', 'pos3', 'tierOf', 'rowOf', 'sectionOf', 'neighbors', 'mirrorOf'] as const;
      for (const k of keys) {
        const x = a[k] as ArrayLike<number>, y = b[k] as ArrayLike<number>;
        let ok = x.length === y.length;
        for (let i = 0; ok && i < x.length; i++) if (x[i] !== y[i] && !(Number.isNaN(x[i]) && Number.isNaN(y[i]))) ok = false;
        if (!ok) fails.push(`${t!.id}: the worker's copy builds a different ${k}`);
      }
    }
    // A ground we did not ship is checked before anything builds it, on either thread.
    const { generateSeatMapAsync } = await import('../src/workers/client');
    const custom = { ...structuredClone(DEFAULT_TEMPLATE), id: 'custom-verify-1', name: 'Verify' };
    const built = await generateSeatMapAsync(custom).catch(() => null);
    if (!built || built.count !== generateSeatMap(DEFAULT_TEMPLATE).count) fails.push('a valid custom stadium is not built');
    const wild = { ...custom, id: 'custom-verify-2', tiers: [{ ...custom.tiers[0], rows: 100000 }] };
    if (await generateSeatMapAsync(wild).then(() => true, () => false)) fails.push('a stadium outside the template limits was built');
    if (await generateSeatMapAsync('no-such-ground').then(() => true, () => false)) fails.push('an unknown ground id was built');
    console.log(`worker templates: all ${all.length} shipped grounds post to the worker; ${sample.length} rebuilt from the copy, seat for seat; a custom one is checked first, and one out of bounds is refused`);
  }
  console.log('editor keeps: colour counts exact after strokes, undo, patterns, fills, remaps, locks and loads | seat runs and partial uploads exact');
  if (fails.length) throw new Error(`performance plan P1: ${fails.slice(0, 10).join('; ')}`);
})();

// ---------------------------------------------------------------------------
// Performance plan P2.7: the catalogue builds each ground on first use, a
// small index carries what lists need, and one ground loads with its own
// league only — always the very template the catalogue has.
// ---------------------------------------------------------------------------
await (async () => {
  const fails: string[] = [];
  const { execFileSync } = await import('node:child_process');
  const { readFileSync: rf } = await import('node:fs');
  // Importing the catalogue builds no geometry; asking for a ground builds that ground.
  const probe = execFileSync(process.execPath, ['--import', 'tsx', '-e', `
    const lazy = await import('./src/core/lazyEntry.ts');
    const cat = await import('./src/core/stadiumCatalog.ts');
    const atImport = lazy.lazyEntryBuilds();
    cat.templateById('kingdom-arena-26k-rb'); cat.templateById('kingdom-arena-26k-rb');
    const afterOne = lazy.lazyEntryBuilds();
    cat.isShippedTemplate(cat.templateById('velodrome-67k'));
    const afterCheck = lazy.lazyEntryBuilds();
    cat.shippedTemplates();
    process.stdout.write(JSON.stringify({ atImport, afterOne, afterCheck, all: lazy.lazyEntryBuilds() }));
  `], { encoding: 'utf8', cwd: process.cwd() });
  const lz = JSON.parse(probe) as { atImport: number; afterOne: number; afterCheck: number; all: number };
  if (lz.atImport !== 0) fails.push(`importing the catalogue built ${lz.atImport} grounds`);
  if (lz.afterOne !== 1) fails.push(`asking for one ground (twice) built ${lz.afterOne}`);
  if (lz.afterCheck !== 2) fails.push(`checking a template is shipped built ${lz.afterCheck - 1} more grounds than the one it is`);
  if (lz.all < 30) fails.push(`only ${lz.all} grounds are built on first use`);

  // The generated index and module list are what the catalogue makes now.
  const { buildIndexFiles, INDEX_PATH, GROUPS_PATH } = await import('./stadium-index.mjs');
  const built = await buildIndexFiles();
  if (rf(INDEX_PATH, 'utf8') !== built.index) fails.push('src/core/stadiumIndex.data.ts is out of date: run `npx tsx scripts/stadium-index.mts`');
  if (rf(GROUPS_PATH, 'utf8') !== built.groups) fails.push('src/core/stadiumGroups.data.ts is out of date: run `npx tsx scripts/stadium-index.mts`');

  const cat = await import('../src/core/stadiumCatalog');
  const idx = await import('../src/core/stadiumIndex');
  const load = await import('../src/core/stadiumLoad');
  // The index says what the catalogue says, in its order.
  if (idx.STADIUM_INDEX.map((e) => e.id).join() !== cat.STADIUM_CATALOG.map((e) => e.id).join()) fails.push('the index does not list the catalogue in its order');
  for (const e of idx.STADIUM_INDEX) {
    const c = cat.entryById(e.id)!;
    if (JSON.stringify(e.meta) !== JSON.stringify(c.meta)) fails.push(`${e.id}: the index has other metadata`);
    if (e.tiers !== cat.tierCount(c.template) || e.sections !== cat.sectionCount(c.template)) fails.push(`${e.id}: the index has other counts`);
  }
  for (const q of [{ league: 'saudi-pro-league' }, { search: 'hilal' }, { tiers: 1 }, { country: 'Europe', minCapacity: 40000 }, { type: 'Oval' as const, source: 'builtin' as const }]) {
    const a = idx.queryIndex(q).map((e) => e.id).join();
    const b = cat.queryCatalog(q).map((e) => e.id).join();
    if (a !== b) fails.push(`index and catalogue disagree on ${JSON.stringify(q)}`);
  }
  // One ground at a time: the same template object as the catalogue's, for every shipped ground.
  const shipped = [...cat.STADIUM_CATALOG, ...cat.LEGACY_STADIUMS];
  for (const e of shipped) {
    const t = await load.loadTemplate(e.id);
    if (t !== cat.templateById(e.id)) fails.push(`${e.id}: loaded on its own it is not the catalogue's template`);
    if (!(await load.isShipped(t!))) fails.push(`${e.id}: loaded on its own it is not recognised as shipped`);
  }
  // A copy is never one of ours, by id or otherwise; an unknown id is unknown.
  const copy = structuredClone(cat.templateById('jewel-jeddah-60k-rb')!);
  if (await load.isShipped(copy)) fails.push('a copy of a shipped template passed as shipped (stadiumLoad)');
  if (cat.isShippedTemplate(copy)) fails.push('a copy of a shipped template passed as shipped (catalogue)');
  if (await load.isShipped({ ...copy, id: 'custom-x-1' })) fails.push('a custom template passed as shipped');
  if ((await load.loadTemplate('no-such-ground')) !== undefined) fails.push('an unknown ground loaded');
  // A custom ground registered in the catalogue still loads by id.
  const custom = { ...structuredClone(cat.templateById('generic-bowl-60k')!), id: 'custom-verify-p27', name: 'Verify' };
  cat.registerCustomStadiums([...cat.STADIUM_CATALOG.filter((e) => e.meta.source === 'custom'), { id: custom.id, template: custom, meta: { name: 'Verify', source: 'custom' } }]);
  if ((await load.loadTemplate(custom.id)) !== custom) fails.push('a custom ground does not load by id');
  if (await load.isShipped(custom)) fails.push('a custom ground passed as shipped');
  cat.registerCustomStadiums([]);
  console.log(`stadium index: ${idx.STADIUM_INDEX.length} grounds, ${built.ids} ids in ${Object.keys((await import('../src/core/stadiumGroups.data')).GROUND_GROUPS).length} modules, up to date | import builds ${lz.atImport} grounds, one ground ${lz.afterOne}, all ${lz.all} on first use | all ${shipped.length} load on their own as the catalogue's own template`);
  if (fails.length) throw new Error(`performance plan P2.7: ${fails.slice(0, 10).join('; ')}`);
})();

// ---- the home page, Direction C (24 Oct 2026): a curated showcase, a
// different hero club on each visit, and one closing band for everyone ----
await (async () => {
  const fails: string[] = [];
  // The closing band is the site's own, whoever visits: it once repainted
  // itself in the last club's colours and read as that club's site.
  const landingTs = roofRead('src/landing.ts', 'utf8');
  const landingHtml = roofRead('landing.html', 'utf8');
  if (/clubBand|final\.ctaClub|--band', /.test(landingTs) || /setProperty\('--band/.test(landingTs)) fails.push('the closing band must not take a club\'s colours');
  if (!/id="final-go" href="\/projects\?new=1"/.test(landingHtml)) fails.push('the closing band starts a plain new project');

  const { curateShowcase } = await import('../src/showcase');
  const item = (id: string, title: string, owner: string, isTemplate = false, hasThumbnail = true) =>
    ({ id, title, ownerId: owner, ownerName: owner, hasThumbnail, likeScore: 0, myVote: 0, updatedAt: '', isTemplate, tags: [], hasPhoto: false });
  const picked = curateShowcase([
    item('a', 'Untitled tifo', 'u1'), item('b', 'My tifo 2', 'u2'), item('c', 'Curva Nord', 'u3'),
    item('d', 'Curva Nord again', 'u3'), item('e', 'Featured', 'u4'), item('f', 'No picture', 'u5', false, false),
    item('t1', 'Starter one', 'lib', true), item('g', 'Saudi blue', 'u6'), item('t2', 'Starter two', 'lib', true),
  ], 'e', 4).map((d) => d.id).join();
  if (picked !== 'c,g,t1,t2') fails.push(`curated showcase: expected c,g,t1,t2, got ${picked}`);

  const { heroPages, pickHeroPage } = await import('../server/src/landingHero');
  const { readFileSync } = await import('node:fs');
  const html = readFileSync('landing.html', 'utf8');
  const { HERO_GROUND_KEYS } = await import('../src/heroGrounds');
  // Each club with its ground's label key, as routes.ts passes them: the
  // caption's script keys (data-i18n-vars) are rewritten per club (P3.3).
  const hero = ((await import('../src/data/heroTifos.json')).default as { club: string; title: string; templateId: string }[])
    .map((h) => ({ ...h, ground: HERO_GROUND_KEYS[h.templateId] }));
  const pages = heroPages(html, hero);
  if (pages.size !== hero.length) fails.push(`one home page per hero club: ${pages.size} of ${hero.length}`);
  for (const { club, title } of hero) {
    const p = pages.get(club) ?? '';
    const ok = p.includes(`id="hero-3d" data-club="${club}"`) && p.includes(`src="/hero/${club}.webp"`) &&
      p.includes(`srcset="/hero/${club}-640.webp 640w, /hero/${club}.webp 960w"`) && p.includes(`>${title.replace(/&/g, '&amp;')}</span>`) &&
      p.includes(`class="hero-club on" data-club="${club}" aria-pressed="true"`) && (p.match(/class="hero-club on"/g)?.length ?? 0) === 1 &&
      p.includes(`club=${club}"`) && p.includes(`ground:${HERO_GROUND_KEYS[hero.find((h) => h.club === club)!.templateId]}"`);
    if (!ok) fails.push(`${club}: its home page does not name it everywhere`);
    for (const f of [`public/hero/${club}.webp`, `public/hero/${club}-640.webp`]) {
      try { if (readFileSync(f).subarray(8, 12).toString() !== 'WEBP') fails.push(`${f} is not a WebP`); } catch { fails.push(`${f} is missing (npx tsx scripts/hero-still.mts ${club})`); }
    }
  }
  if (heroPages('<html>no hero</html>', hero).size !== 0) fails.push('a page without the hero should get no versions');
  if (pickHeroPage(new Map(), 'as is') !== 'as is') fails.push('no versions should serve the page as it is');
  if (pickHeroPage(pages, '', () => 0.999) !== [...pages.values()].at(-1)) fails.push('pickHeroPage should cover the last club');
  console.log(`home page: one closing band for everyone, curated showcase, ${pages.size} hero clubs each with its picture`);
  if (fails.length) throw new Error(`home page: ${fails.slice(0, 10).join('; ')}`);
})();

// ---------------------------------------------------------------------------
// Performance plan P3.7 (October 2026): the autosave compressed. A draft goes
// into IndexedDB as gzip-compressed JSON; reading it back is bounded, and
// anything damaged reads as no draft. The writer may now write
// asynchronously: writes go one at a time and in order, "saved" only once a
// write has finished, and leaving the page writes synchronously whatever is
// not already stored for sure.
await (async () => {
  const fails: string[] = [];
  const { packDraft, unpackDraft, DRAFT_MAX_BYTES } = await import('../src/core/draftStore');
  const { buildDraft, createDraftWriter } = await import('../src/core/draft');
  const { generateSeatMap: gen } = await import('../src/core/seatmap');
  const cat = await import('../src/core/stadiumCatalog');
  const ground = cat.templateById('bernabeu-83k')!;
  const m = gen(ground);
  // A busy design: stripes, a crest-like blob and noise, about what a finished tifo holds.
  const cells = new Uint8Array(m.count);
  let seed = 11;
  const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < m.count; i++) cells[i] = ((m.tierOf[i] + Math.floor(m.uv[i * 2] * 48)) % 5) + 1;
  for (let k = 0; k < 9000; k++) cells[rnd(m.count)] = rnd(6);
  const env = buildDraft({ title: 'Verify busy', templateId: ground.id, templateVersion: ground.version, palette: ['#262a33', '#1c5fd9', '#f2f1ec', '#e8b73a', '#c0392b', '#111111'], cells, textObjects: [], designId: null, projectId: 'lverify0001' });
  const json = JSON.stringify(env);
  const t0 = performance.now();
  const packed = await packDraft(env, json);
  const packMs = performance.now() - t0;
  if ('error' in packed) throw new Error(`P3.7: a busy draft could not be packed (${packed.error})`);
  const t1 = performance.now();
  const back = await unpackDraft(packed.record);
  const unpackMs = performance.now() - t1;
  if (!back || JSON.stringify(back) !== json) fails.push('a packed draft does not unpack to the very same JSON');
  // Damaged records are no draft, never a throw.
  const gz = packed.record.gz;
  const bad: [string, unknown][] = [
    ['truncated', { ...packed.record, gz: gz.slice(0, gz.length >> 1) }],
    ['one byte off', { ...packed.record, gz: Uint8Array.from(gz, (b, i) => (i === (gz.length >> 1) ? b ^ 0xff : b)) }],
    ['random bytes', { ...packed.record, gz: Uint8Array.from({ length: 4096 }, () => rnd(256)) }],
    ['empty', { ...packed.record, gz: new Uint8Array(0) }],
    ['the wrong version', { ...packed.record, v: 1 }],
    ['no bytes at all', { v: 2, savedAt: 1, chars: 10 }],
    ['not an object', 'tifo'],
    ['null', null],
    ['a length that does not match', { ...packed.record, chars: packed.record.chars + 1 }],
  ];
  for (const [what, rec] of bad) {
    try {
      if ((await unpackDraft(rec)) !== null) fails.push(`a ${what} record read as a draft`);
    } catch (e) {
      fails.push(`a ${what} record threw (${(e as Error).message})`);
    }
  }
  // A record that unpacks past the cap: reading stops there.
  const bombBytes = new Uint8Array(DRAFT_MAX_BYTES * 3).fill(32);
  const bomb = new Uint8Array(await new Response(new Blob([bombBytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const t2 = performance.now();
  if ((await unpackDraft({ v: 2, savedAt: 1, chars: 1000, gz: bomb })) !== null) fails.push('a record that unpacks to three times the cap was read');
  const bombMs = performance.now() - t2;
  // Valid JSON that is not a draft.
  const notDraft = new Uint8Array(await new Response(new Blob([new TextEncoder().encode('{"v":1}')]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  if ((await unpackDraft({ v: 2, savedAt: 1, chars: 7, gz: notDraft })) !== null) fails.push('JSON that is not a draft was read as one');
  // The cap is the one localStorage had.
  const huge = { ...env, doc: { ...env.doc, meta: { ...env.doc.meta, title: 'x'.repeat(DRAFT_MAX_BYTES / 2) } } };
  const refused = await packDraft(huge as typeof env);
  if (!('error' in refused) || refused.error !== 'too-big') fails.push('a draft over the cap was packed');

  // -- the writer --
  const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let n = 0;
  // Built afresh each time, as the editor does: a new savedAt and a new document createdAt.
  const mk = () => buildDraft({ title: `T${n}`, templateId: ground.id, templateVersion: ground.version, palette: env.doc.palette, cells, textObjects: [], designId: null, projectId: 'lverify0001' });
  {
    // Writes go one at a time, in order, and the later one carries the later state.
    const landed: string[] = [];
    const results: boolean[] = [];
    let inFlight = 0, most = 0;
    const w = createDraftWriter(mk, (r) => results.push(r.ok), 20, async (e, j) => {
      inFlight++; most = Math.max(most, inFlight);
      await tick(e.title === 'T1' ? 80 : 5);
      landed.push(JSON.parse(j).title);
      inFlight--;
      return { ok: true, bytes: j.length };
    });
    n = 1; const a = w.flush();
    n = 2; const b = w.flush();
    n = 3; w.schedule();
    const [ra, rb] = await Promise.all([a, b]);
    await tick(120);
    if (most !== 1) fails.push(`writer: ${most} writes were on their way at once`);
    if (landed.join() !== 'T1,T3') fails.push(`writer: writes landed as ${landed.join()} (the second is built when it starts, from the latest state)`);
    if (!ra?.ok || !rb?.ok) fails.push('writer: flush() did not resolve with its write\'s result');
    if (results.length !== landed.length) fails.push('writer: a result was reported for a write that had not finished');
  }
  {
    // Leaving the page: synchronous, and only when what would be written is not stored for sure.
    const now: string[] = [];
    let slow: (() => void) | null = null;
    const w = createDraftWriter(mk, () => {}, 10_000, (_e, j) => new Promise((res) => { slow = () => res({ ok: true, bytes: j.length }); }), {
      writeNow: (e) => { now.push(e.title); return { ok: true, bytes: 1 }; },
    });
    n = 5;
    w.known({ ...mk() });
    if (w.flushNow() !== null || now.length) fails.push('writer: leaving with the design exactly as it was opened wrote anyway');
    n = 6;
    if (!w.flushNow() || now.join() !== 'T6') fails.push('writer: leaving after a change that scheduled nothing did not write it');
    if (w.flushNow() !== null || now.length !== 1) fails.push('writer: leaving twice with nothing new wrote twice');
    // A change that is not in the envelope (a banner rides on the write's result) still writes on leaving.
    w.schedule();
    if (!w.flushNow() || now.length !== 2) fails.push('writer: leaving with a change scheduled wrote nothing, because the envelope looked the same');
    now.length = 1;
    n = 7;
    const p = w.flush();
    if (!w.writing) fails.push('writer: an asynchronous write is not reported as on its way');
    if (!w.flushNow() || now.join() !== 'T6,T7') fails.push('writer: leaving while a write was still on its way did not write synchronously');
    (slow as unknown as () => void)();
    await p;
    if (w.flushNow() !== null) fails.push('writer: leaving after the write landed wrote again');
    // A write that failed is not trusted on leaving.
    const w2 = createDraftWriter(mk, () => {}, 10_000, async () => ({ ok: false, reason: 'quota' }), { writeNow: (e) => { now.push(e.title); return { ok: true, bytes: 1 }; } });
    n = 8;
    await w2.flush();
    if (!w2.flushNow()) fails.push('writer: leaving after a failed write did not write');
  }
  {
    // Held during a gesture, and written when it ends.
    let gesture = true;
    const wrote: number[] = [];
    const w = createDraftWriter(mk, () => {}, 10, async () => { wrote.push(Date.now()); return { ok: true, bytes: 1 }; }, { held: () => gesture });
    w.schedule();
    await tick(120);
    if (wrote.length) fails.push('writer: wrote in the middle of a gesture');
    gesture = false;
    w.release();
    await tick(60);
    if (wrote.length !== 1) fails.push(`writer: the end of the gesture did not write (${wrote.length})`);
  }
  // Two drafts of the same design built apart are the same content; any real difference is not.
  {
    const { contentOf } = await import('../src/core/draft');
    n = 20;
    const a = JSON.stringify(mk());
    await tick(5);
    const b = JSON.stringify(mk());
    n = 21;
    const c = JSON.stringify(mk());
    if (a === b) fails.push('(two drafts built apart were byte-identical: the check below proves nothing)');
    if (contentOf(a) !== contentOf(b)) fails.push('the same design built twice reads as different content');
    if (contentOf(a) === contentOf(c)) fails.push('a different title reads as the same content');
    const tricky = JSON.stringify(buildDraft({ title: 'a "createdAt":"x" title', templateId: ground.id, templateVersion: ground.version, palette: env.doc.palette, cells, textObjects: [], designId: null }));
    if (!contentOf(tricky).includes('\\"createdAt\\":\\"x\\"')) fails.push('a title that spells a createdAt key was taken for one');
  }
  console.log(`P3.7 compressed autosave: a busy Bernabeu draft (${json.length.toLocaleString()} characters) packs into ${packed.bytes.toLocaleString()} bytes (${(json.length * 2 / packed.bytes).toFixed(0)}x smaller than localStorage held it) in ${packMs.toFixed(0)} ms, unpacks in ${unpackMs.toFixed(0)} ms | ${bad.length} damaged records and a ${(DRAFT_MAX_BYTES * 3 / 1e6).toFixed(1)} MB bomb read as no draft (the bomb stopped in ${bombMs.toFixed(0)} ms) | the writer goes in order, says "saved" only once written, and leaves synchronously`);
  if (fails.length) throw new Error(`performance plan P3.7: ${fails.join('; ')}`);
})();

// ---- the design system only gets tighter (25 Oct 2026) ----
// The design-principles review found the type scale in ui/tokens.css used 0
// times against 480 raw px font sizes, no spacing scale, and raw colours and
// inline styles all over. These are the counts after the editor and the
// touched public pages moved onto the scales: each may go down, never up. A
// new size, colour or inline style belongs in tokens.css (or the page's own
// token block), and lowering a ceiling here is how a clean-up is banked.
await (async () => {
  const { readdirSync, readFileSync: dsRead } = await import('node:fs');
  const { join } = await import('node:path');
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? (d.name === 'vendor' ? [] : walk(join(dir, d.name))) : d.name.endsWith('.css') ? [join(dir, d.name)] : []);
  const TOKEN_FILES = new Set([join('src', 'ui', 'tokens.css'), join('src', 'ui', 'colorScheme.css')]);
  let rawSizes = 0, tokenSizes = 0, rawColours = 0, motionTokens = 0;
  const transitionAll: string[] = [];
  for (const f of walk('src')) {
    const s = dsRead(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    rawSizes += (s.match(/font-size:\s*\d+(?:\.\d+)?px/g) ?? []).length + (s.match(/font:\s*(?:\d00\s+)?\d+(?:\.\d+)?px/g) ?? []).length;
    tokenSizes += (s.match(/font-size:\s*var\(--fs-/g) ?? []).length;
    if (!TOKEN_FILES.has(f)) rawColours += (s.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).length;
    // Motion (docs/DESIGN.md): name what moves, never "all" — it animates
    // layout and colour that were never meant to move, and costs frames.
    const all = s.match(/transition(?:-property)?:\s*(?:[^;{}]*,\s*)?all\b/g) ?? [];
    if (all.length) transitionAll.push(`${f} (${all.length})`);
    motionTokens += (s.match(/var\(--(?:duration|ease)-/g) ?? []).length;
  }
  const inline = readdirSync('.').filter((f) => f.endsWith('.html')).reduce((n, f) => n + (dsRead(f, 'utf8').match(/\sstyle="/g) ?? []).length, 0);
  const CEILING = { rawSizes: 155, rawColours: 368, inline: 96 };
  const fails: string[] = [];
  if (rawSizes > CEILING.rawSizes) fails.push(`${rawSizes} raw px font sizes in src/**/*.css (ceiling ${CEILING.rawSizes}): use var(--fs-*)`);
  if (rawColours > CEILING.rawColours) fails.push(`${rawColours} raw colours outside the token files (ceiling ${CEILING.rawColours}): add a token`);
  if (inline > CEILING.inline) fails.push(`${inline} inline style attributes in the pages (ceiling ${CEILING.inline}): use a class`);
  if (tokenSizes < 300) fails.push(`only ${tokenSizes} font sizes use the scale (was 316): something moved off it`);
  // The editor's Arabic step: reading text one size up (floodlight.css).
  const fl = dsRead('src/ui/floodlight.css', 'utf8');
  if (!/:root\[dir="rtl"\]\s*\{\s*--fs-2xs:12px;\s*--fs-xs:13px;/.test(fl)) fails.push('the editor lost its Arabic type step');
  if (transitionAll.length) fails.push(`"transition: all" in ${transitionAll.join(', ')}: list the properties that move`);
  // The motion scale exists and stops under reduced motion: every duration
  // and distance is zeroed there, so anything built on it stops too.
  const tk = dsRead('src/ui/tokens.css', 'utf8');
  const MOTION = ['--duration-micro', '--duration-quick', '--duration-fast', '--duration-medium', '--duration-slow', '--duration-very-slow', '--duration-stagger', '--distance-micro', '--distance-small', '--distance-base', '--distance-medium', '--blur-small'];
  const reduced = tk.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
  for (const v of MOTION) {
    if (!new RegExp(`${v}:\\s*\\d`).test(tk)) fails.push(`the motion token ${v} is missing from tokens.css`);
    else if (!new RegExp(`${v}:\\s*0(?:ms|px)?\\s*;`).test(reduced)) fails.push(`${v} keeps moving under reduced motion`);
  }
  if (!/--ease-smooth-out:\s*cubic-bezier/.test(tk)) fails.push('the default easing --ease-smooth-out is missing');
  if (motionTokens < 10) fails.push(`only ${motionTokens} transitions use the motion tokens: something moved off them`);
  console.log(`design system: ${tokenSizes} font sizes on the scale, ${rawSizes} raw (ceiling ${CEILING.rawSizes}), ${rawColours} raw colours (ceiling ${CEILING.rawColours}), ${inline} inline styles (ceiling ${CEILING.inline}) | motion: ${motionTokens} uses of the motion tokens, 0 "transition: all", all ${MOTION.length} durations and distances stop under reduced motion`);
  if (fails.length) throw new Error(`design system: ${fails.join('; ')}`);
})();

// Pro film (ui/proFilm.ts, simulator/tifoSplit.ts): a tifo across the gap
// between Kingdom Arena's north tiers, where the boxes are, is told before
// filming that no camera can show that band; one on a stand without a gap is not.
await (async () => {
  const { tifoSplit, SPLIT_TELLS } = await import('../src/render/simulator/tifoSplit');
  const { templateById } = await import('../src/core/stadiumCatalog');
  const share = (id: string, inside: (x: number, z: number) => boolean): number => {
    const m = generateSeatMap(templateById(id)!);
    return tifoSplit(m.uv, m.count, (i) => inside(m.pos3[i * 3], m.pos3[i * 3 + 2]));
  };
  const kingdom = share('kingdom-arena-26k', (x, z) => z > 35 && Math.abs(x) < 30);
  const jewel = share('jewel-jeddah-60k', (x, z) => x > 54 && Math.abs(z) < 25);
  const anfield = share('anfield-61k', (x, z) => x < -54 && Math.abs(z) < 25);
  console.log(`tifo split by a gap between tiers: Kingdom north ${(kingdom * 100).toFixed(0)}% of its height (told), Jewel end ${(jewel * 100).toFixed(0)}%, Anfield Kop ${(anfield * 100).toFixed(0)}% (not told)`);
  if (kingdom < SPLIT_TELLS || jewel >= SPLIT_TELLS || anfield >= SPLIT_TELLS) throw new Error('the Pro film must tell a tifo that crosses a gap between tiers, and only that');
})();

// Pro exports, the parts that are plain arithmetic (15 Nov 2026): the ZIP the
// designer pack saves, the one-page PDF of the proposal sheet, the Reel's
// clock, the two phases, and the LED board file's sizes.
await (async () => {
  const { zipStore, crc32 } = await import('../src/core/zipStore');
  const { pdfFromJpeg } = await import('../src/core/pdfImage');
  const { reelDirector, REEL } = await import('../src/render/simulator/reel');
  const { phaseOneCells, flipKeys, phaseAt, PHASES, PHASE_DESIGN, PHASE_EDGE } = await import('../src/render/simulator/phases');
  const { cleanFileSize, LED_FILE } = await import('../src/render/simulator/ledFile');
  const { FILM_TIMES } = await import('../src/render/simulator/filmPlan');
  const fails: string[] = [];
  const need = (ok: boolean, what: string): void => { if (!ok) fails.push(what); };

  // ZIP: the well-known CRC, and a file read back by walking its own directory.
  need(crc32(new TextEncoder().encode('123456789')) === 0xcbf43926, 'crc32("123456789") is not 0xCBF43926');
  const files = [{ name: 'تيفو-square-2160x2160.png', data: new Uint8Array([1, 2, 3, 4, 5]) }, { name: 'a/b.txt', data: new TextEncoder().encode('hello') }];
  const zip = zipStore(files, new Date(2026, 10, 15, 12, 0, 0));
  const zv = new DataView(zip.buffer);
  const eocd = zip.length - 22;
  need(zv.getUint32(eocd, true) === 0x06054b50 && zv.getUint16(eocd + 10, true) === 2, 'the ZIP has no end record for its two files');
  let dir = zv.getUint32(eocd + 16, true);
  for (const f of files) {
    need(zv.getUint32(dir, true) === 0x02014b50, 'a directory entry is missing');
    const nameLen = zv.getUint16(dir + 28, true);
    const at = zv.getUint32(dir + 42, true);
    const name = new TextDecoder().decode(zip.subarray(dir + 46, dir + 46 + nameLen));
    const dataAt = at + 30 + zv.getUint16(at + 26, true);
    const data = zip.subarray(dataAt, dataAt + zv.getUint32(at + 18, true));
    need(name === f.name && (zv.getUint16(dir + 8, true) & 0x0800) !== 0, `the ZIP lost the name ${f.name}`);
    need(data.length === f.data.length && data.every((b, i) => b === f.data[i]) && zv.getUint32(dir + 16, true) === crc32(f.data), `the ZIP lost the bytes of ${f.name}`);
    dir += 46 + nameLen;
  }

  // PDF: every object where the cross-reference table says it is.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = pdfFromJpeg(jpeg, 2480, 3508, 595.28, 841.89);
  const text = Buffer.from(pdf).toString('latin1');
  const xrefAt = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)?.[1] ?? -1);
  need(text.startsWith('%PDF-1.4') && text.slice(xrefAt, xrefAt + 4) === 'xref', 'the PDF does not end on its cross-reference table');
  const offs = [...text.slice(xrefAt).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  need(offs.length === 5 && offs.every((o, i) => text.slice(o, o + 7) === `${i + 1} 0 obj`), 'a PDF object is not where the table says');
  need(text.includes('/MediaBox [0 0 595.28 841.89]') && text.includes('/Width 2480 /Height 3508') && text.includes('/Filter /DCTDecode /Length 4'), 'the PDF page is not A4 with the picture on it');

  // The Reel: the film's own clock up to the pull-back's end, never into its fade, and a last frame.
  for (const seconds of [15, 30] as const) {
    const d = reelDirector({ seconds, hook: 'x', end: { title: 'T' } }, []);
    let top = 0;
    for (let r = 0; r <= seconds; r += 1 / 30) top = Math.max(top, d.at(r).t);
    need(d.at(3).t === 3 && d.at(REEL.act).t === REEL.act, `a ${seconds} s Reel does not follow the film's clock`);
    need(top <= REEL.holdUntil + 1e-9 && REEL.holdUntil < FILM_TIMES.fadeFrom, `a ${seconds} s Reel runs into the film's fade to black`);
    need(d.at(0).hook === 0 && d.at(2).hook === 1 && d.at(FILM_TIMES.revealAt).hook === 0, 'the opening line is not gone before the first card');
    need(d.at(seconds).end === 1 && d.at(d.endAt - 0.01).end === 0 && d.endAt > REEL.act, 'the closing frame is not the last thing in the Reel');
  }
  const cut = { name: 'c', position: [0, 2, 0] as [number, number, number], target: [0, 10, 40] as [number, number, number], fov: 60 };
  const d30 = reelDirector({ seconds: 30 }, [{ from: cut, to: { ...cut, position: [8, 2, 0] } }]);
  need(d30.at(REEL.act + 1).shot?.name === 'c' && d30.at(REEL.act + 7).shot === null && reelDirector({ seconds: 15 }, [{ from: cut, to: cut }]).at(12).shot === null, 'the cuts round the tifo are for 30 seconds only, and never longer than six seconds each');

  // Two phases: the design's own colours on the same seats, and each card turned exactly once.
  const map = { count: 8, xy: new Float32Array([0, 0, 10, 0, 20, 0, 30, 0, 0, 10, 10, 10, 20, 10, 30, 10]) };
  const cells = [1, 1, 2, 3, 1, 0, 2, 1];
  const bands = phaseOneCells(map, cells, 4, 'bands');
  const one = phaseOneCells(map, cells, 4, 'one');
  need([...bands].join() === '1,1,1,1,2,0,2,2' && [...one].join() === '1,1,1,1,1,0,1,1', `the first phase is not the design's two most-used colours on its own seats (${[...bands].join()})`);
  need([...phaseOneCells(map, [0, 0, 0, 0, 0, 0, 0, 0], 4, 'stripes')].every((c) => c === 0), 'an empty design has a first phase');
  const keys = new Float32Array([5.6, 6, 6.5, 7, 7.5, -1e6, 8, 8.2]);
  const turn = flipKeys(keys, (i) => cells[i] !== 0);
  need(turn[5] === Infinity && Math.abs(turn[0] - PHASES.flipAt) < 1e-6 && Math.abs(turn[7] - (PHASES.flipAt + PHASES.flipSpread)) < 1e-6, 'the turn does not cross the tifo in the order the cards went up');
  need(phaseAt(8, turn[0], 1) === 1 && phaseAt(turn[0], turn[0], 1) === PHASE_EDGE && phaseAt(turn[0] + 1, turn[0], 1) === PHASE_DESIGN && phaseAt(0, Infinity, 0) === PHASE_DESIGN, 'a card does not go colour, edge, design');
  need(PHASES.flipAt + PHASES.flipSpread + 2 < FILM_TIMES.fadeFrom, 'the design is on show for under two seconds before the film fades');

  // The LED board file: a typed size is kept inside what a canvas can hold.
  const big = cleanFileSize('99999', '5');
  const none = cleanFileSize('', 'abc');
  need(big.width === LED_FILE.maxW && big.height === LED_FILE.minH && none.width === LED_FILE.defaultW && none.height === LED_FILE.defaultH, 'the LED board file takes a size a canvas cannot hold');

  console.log(`pro exports: a ZIP of ${files.length} read back by its directory | a ${pdf.length}-byte A4 PDF with every object where its table says | the Reel keeps the film's clock to ${REEL.act} s and ends on its last frame | two phases: colours, edge, design, turned by ${PHASES.flipAt + PHASES.flipSpread} s | LED board file sizes kept to ${LED_FILE.maxW} × ${LED_FILE.maxH}`);
  if (fails.length) throw new Error(`pro exports: ${fails.join('; ')}`);
})();
