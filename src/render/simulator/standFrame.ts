import type { SeatMap } from '../../core/types';

/**
 * A stand, described as a surface you can put a banner on.
 *
 * Everything else in the simulator places things with world coordinates and a
 * yaw, which works for a floodlight mast and falls apart for a banner: drag one
 * sideways along a curved end stand in world X and it walks straight through
 * the seats. A banner belongs to the stand it hangs on, so it is placed in the
 * stand's OWN coordinates — along it, up it, out from it — and this module is
 * what turns those three numbers back into a point in the bowl.
 *
 * It is built entirely from the seat map, so it adapts to any template: the
 * stands are whatever shape that ground's stands are.
 */

export interface SurfacePoint {
  /** World position on (or just off) the stand's face. */
  x: number;
  y: number;
  z: number;
  /** Unit vector along the stand, in the direction of increasing `alongU`. */
  rx: number;
  rz: number;
  /** Unit vector out of the stand, toward the pitch. */
  ox: number;
  oz: number;
}

export interface StandFrame {
  stand: 0 | 1 | 2 | 3;
  /** Metres along the stand's front, measured around the curve. */
  widthM: number;
  /** Metres from the front rail to the back row, vertically. */
  heightM: number;
  /**
   * Metres UP THE SLOPE from the front rail to the back row.
   *
   * The one a banner is measured against. A stand 24 m high with 40 m of
   * terracing behind it is 46 m of surface, and a banner "18 m high" covers 18
   * metres of THAT, not 18 metres of altitude. Sizing against the vertical
   * height is how a banner ends up covering three quarters of a stand when it
   * was meant to cover a third.
   *
   * `slopeAt` over the whole stand — see the note there for why it is
   * measured in the (radius, height) plane. Across every ground in the
   * catalogue the rake varies by 1-6% between one run of blocks and another,
   * so this single number describes a stand well; the two-tier bend is in it
   * because the measure follows the surface.
   */
  slopeM: number;
  /** Lowest and highest seat elevation. */
  minY: number;
  maxY: number;
  /** Elevation of the pitch-side rail — the top of the dark front wall. */
  railY: number;
  /** Where a roof rig would be: above the back of the stand. */
  roofY: number;
  /**
   * The underside of the roof's leading edge over this stand, at its lowest:
   * what a flown banner hangs below. Null where the stand has no roof, and a
   * flown banner there stands on poles.
   */
  roofEdgeY: number | null;
  /**
   * Where a rope from a point of this stand is tied: the roof's leading edge
   * straight behind (or in front of) it, or null where there is no roof over
   * that part of the stand.
   *
   * `alongU` gives the direction (out of the stand there); `x`, `z` the point
   * the rope leaves from, the stand's front at `alongU` if omitted. With `y`,
   * the height it leaves from, the answer is also null where a straight rope
   * from there to the edge would go through the seats: a low sheet under a
   * roof that only just clears a steep stand cannot be tied to it.
   */
  roofTie(alongU: number, x?: number, z?: number, y?: number): { x: number; y: number; z: number } | null;
  /** Any seats at all? A box arena's corners have none. */
  ok: boolean;
  /**
   * A point on the stand's face.
   *
   * `alongU` runs 0..1 from one end of the stand to the other, `heightV` runs
   * 0 at the front rail to 1 at the back row. Both are clamped, so a banner
   * dragged past the end of a stand stops at the end rather than teleporting
   * onto the next one.
   */
  pointAt(alongU: number, heightV: number): SurfacePoint;
  /**
   * The outward normal of the seating at a point — up and out of the terracing.
   *
   * This is what lets a banner lie a metre and a half PROUD of the stand
   * instead of inside it. Hanging a sheet straight down in world space from a
   * point half way up a raked stand buries it in the seats below within a
   * couple of metres, which is exactly what the first version of the rig did.
   */
  normalAt(alongU: number, heightV: number): { nx: number; ny: number; nz: number };
  /** A coarse triangle mesh of the face, for raycasting a drag onto it. */
  surfaceGrid(cols: number, rows: number): { positions: Float32Array; indices: Uint32Array };

  /**
   * Metres across the stand between two `alongU`, at a given height.
   *
   * NOT the same as a fraction of `widthM`, and the difference is large. A
   * bowl's back row sits on a bigger radius than its front rail, so the same
   * angular span is far longer up the back: on the generic bowl, four blocks
   * measure 74 m at the rail and 115 m at the back row.
   *
   * A banner high on a stand is therefore half as wide again as its share of
   * `widthM` suggests, and sizing it off the rail understates its seams, its
   * weight and the shape its artwork is stretched into. Measured by walking
   * the row rather than assumed, because a superellipse does not have a
   * radius to divide by.
   */
  widthAt(u0: number, u1: number, heightV: number): number;

  /**
   * Metres UP THE SLOPE across a run of the stand, between two heights.
   *
   * Measured in the (radius, height) plane rather than in world space, and
   * that is not a refinement — it is the difference between a number and
   * noise. A column of this surface is interpolated through individual seat
   * positions, and consecutive seats jitter sideways; a 3-D arc length
   * therefore picks up that jitter and DIVERGES as you sample it more finely.
   * On the generic bowl the same 48 m rake measured 48 m at 8 steps, 75 m at
   * 64 and 214 m at 256. Two rounds of banner bugs came out of trusting it:
   * the "corner rake is four times the centre" I fixed last time was this
   * artefact, not geometry.
   *
   * Going back up a stand, radius and height both increase monotonically, and
   * the lateral jitter is entirely in the direction that (r, y) throws away.
   * So this converges: 48.0 m at 8 steps, 48.1 m at 64.
   *
   * Taken as the median across the run, so one degenerate column at the very
   * edge of a stand — where the bins straddle the corner — cannot move it.
   */
  slopeAt(u0: number, u1: number, v0: number, v1: number): number;

  /**
   * The blocks this stand is divided into, left to right.
   *
   * These are the real ones — the wedges of seating between the radial
   * aisles, which are the black gaps you can see running up every stand in
   * the bowl. They are found by looking for the gaps in the seating rather
   * than by dividing the stand into equal parts, so they land on the aisles
   * whatever the template does.
   *
   * They exist because free placement was a mistake. A banner dragged along a
   * continuous slider has no reason to line up with anything, ends up
   * straddling two aisles with a corner hanging off the end of the stand, and
   * a sheet sized in metres on a slider has no idea how much stand there is
   * to cover. A crew does not think that way: they think "the whole of block
   * 4 and 5". Blocks make that the unit.
   */
  blocks: StandBlock[];

  /**
   * The tiers, as bands of `heightV`.
   *
   * The vertical half of the same idea, and the same reason: a banner belongs
   * to a tier, not to an arbitrary height up a rake that happens to cross a
   * walkway.
   */
  tiers: TierBand[];
}

export interface StandBlock {
  /** Extent across the stand, in `alongU`. */
  u0: number;
  u1: number;
  /** Centre, and real width along the front rail in metres. */
  centerU: number;
  widthM: number;
}

export interface TierBand {
  /** Extent up the stand, in `heightV`. */
  v0: number;
  v1: number;
  /** Length of this band measured UP THE SLOPE, in metres. */
  slopeM: number;
  /**
   * How many rows of seats the tier has on this stand.
   *
   * A sign is held in a ROW — the front one, the fifth — and a row is the unit
   * people standing in a stand actually count in. The rows of a tier are
   * evenly spaced in height (the seat map lays them out at a fixed rise), so
   * row `r` is at `v0 + (v1 - v0) * r / (rows - 1)`: see `rowV`.
   */
  rows: number;
}

/** The `heightV` of a tier's row, counted from its front. */
export function rowV(band: TierBand, row: number): number {
  const n = Math.max(1, band.rows);
  if (n <= 1) return band.v0;
  const r = Math.max(0, Math.min(n - 1, row));
  return band.v0 + ((band.v1 - band.v0) * r) / (n - 1);
}

/** Columns per quarter of the perimeter. A wider window gets proportionally more. */
const COLS_PER_STAND = 56;

/** Which stand a perimeter fraction belongs to — the app's existing convention. */
export function standOfU(u: number): 0 | 1 | 2 | 3 {
  return Math.floor(((u + 0.125) % 1) * 4) as 0 | 1 | 2 | 3;
}

/**
 * Where a stand STARTS, as a perimeter fraction.
 *
 * Read this off the classifier rather than guessing it: `standOfU` puts a seat
 * on stand s when `floor(((u + 0.125) % 1) * 4) === s`, which is true for
 * u in [s/4 - 0.125, (s+1)/4 - 0.125). The first attempt here used
 * `s*0.25 + 0.125`, which is the stand's END — so every seat fell outside the
 * window, every stand reported itself empty, and every banner hung on the
 * fallback flat wall. The shot harness's census caught it; the screenshots did
 * not, because a banner on a plausible wall looks like a banner.
 */
function standU0(stand: 0 | 1 | 2 | 3): number {
  return (stand * 0.25 - 0.125 + 1) % 1;
}

/** `alongU` (0..1 across a frame's window) as a perimeter fraction. */
export function alongToU(stand: 0 | 1 | 2 | 3, alongU: number, stands = 1): number {
  return (standU0(stand) + clamp01(alongU) * 0.25 * stands) % 1;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * A column of the stand: ONE POINT PER ROW OF SEATING, not one per seat.
 *
 * A column is a 1/56 slice of a stand, which is a couple of metres wide, and
 * the seats inside it scatter across that width. Threading the surface
 * through every one of them in elevation order makes it zig-zag sideways by
 * a seat's width between consecutive points — noise at a scale far below
 * anything the stand actually does.
 *
 * That noise is the hidden cause of a long run of banner problems. It made
 * arc length along a column diverge as you sampled it more finely (a 48 m
 * rake measured 214 m at 256 steps), which made every "metres down the
 * slope" figure depend on its step count; and a banner with rows a
 * centimetre apart in `heightV` inherited the zig-zag as a visible ripple.
 *
 * Averaging each row's seats within the column removes it at the source. The
 * profile that comes out is the real one — the noses of the steps — and it
 * is smooth, monotone and resolution-independent.
 */
interface Column {
  /** Row centres in this column, sorted by elevation. */
  ys: number[];
  xs: number[];
  zs: number[];
}

/**
 * A frame over one stand.
 *
 * The common case, and a thin wrapper over the general one below.
 */
export function buildStandFrame(map: SeatMap, stand: 0 | 1 | 2 | 3, roofRise = 9): StandFrame {
  return buildSpanFrame(map, stand, 1, roofRise);
}

/**
 * One frame per (stand, window), built on first use and kept.
 *
 * Three places need the same frames — the editor's panel, its 3D bowl and
 * Match Day — and each used to keep its own copy of this cache. It is here so
 * they cannot drift: a frame is a pure function of the seat map, so one cache
 * per map gives every one of them the same answer to "how many blocks".
 * Building one costs 7 ms on average and 27 at worst across the catalogue.
 */
export function spanFrameCache(map: SeatMap): (stand: 0 | 1 | 2 | 3, stands?: number) => StandFrame {
  const hit = FRAME_CACHES.get(map);
  if (hit) return hit;
  const frames = new Map<number, StandFrame>();
  const frameFor = (stand: 0 | 1 | 2 | 3, stands = 1): StandFrame => {
    const n = Math.max(1, Math.min(2, Math.round(stands)));
    const key = stand * 8 + n;
    let f = frames.get(key);
    if (!f) {
      f = buildSpanFrame(map, stand, n);
      frames.set(key, f);
    }
    return f;
  };
  FRAME_CACHES.set(map, frameFor);
  return frameFor;
}

/** Per seat map, so every caller holding the same map shares one set of frames. */
const FRAME_CACHES = new WeakMap<SeatMap, (stand: 0 | 1 | 2 | 3, stands?: number) => StandFrame>();

/**
 * A frame over `stands` consecutive stands, starting at `stand`.
 *
 * The geometry never cared that a stand was a quarter of the bowl — every
 * measurement in here is relative to the window it was built over. So a
 * banner that stretches across two stands, wrapping the corner between them,
 * is not a special case: it is this frame with a window twice as wide, and
 * every block, tier, width, rake and normal follows.
 *
 * The column count scales with the window so the resolution per metre of
 * stand is the same either way; nothing downstream can tell the difference.
 */
export function buildSpanFrame(
  map: SeatMap,
  stand: 0 | 1 | 2 | 3,
  stands: number,
  roofRise = 9,
): StandFrame {
  const span = Math.max(1, Math.min(4, Math.round(stands)));
  const COLS = COLS_PER_STAND * span;
  const { u0, width } = standWindow(map, stand, span);
  const cols: Column[] = Array.from({ length: COLS }, () => ({ ys: [], xs: [], zs: [] }));
  let minY = Infinity;
  let maxY = -Infinity;
  let n = 0;

  // Accumulated per (column, row) and averaged below — see `Column`.
  const acc = new Map<number, { x: number; y: number; z: number; n: number }>();
  for (let i = 0; i < map.count; i++) {
    const u = map.uv[i * 2];
    // Position across the window, 0..1. The +1 keeps the East stand — which
    // straddles u = 0 — from wrapping into a negative index. Selecting by the
    // window rather than by `standOfU` is what lets the window be wider than
    // one stand.
    const su = (((u - u0 + 1) % 1) / width);
    if (su < 0 || su >= 1) continue;
    const ci = Math.min(COLS - 1, Math.floor(su * COLS));
    const y = map.pos3[i * 3 + 1];
    const key = ci * 65536 + map.tierOf[i] * 4096 + map.rowOf[i];
    let a = acc.get(key);
    if (!a) { a = { x: 0, y: 0, z: 0, n: 0 }; acc.set(key, a); }
    a.x += map.pos3[i * 3];
    a.y += y;
    a.z += map.pos3[i * 3 + 2];
    a.n++;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    n++;
  }
  for (const [key, a] of acc) {
    const c = cols[Math.floor(key / 65536)];
    c.xs.push(a.x / a.n);
    c.ys.push(a.y / a.n);
    c.zs.push(a.z / a.n);
  }

  if (n === 0 || !isFinite(minY)) {
    // A stand with no seats (an open corner) still has to answer, so it answers
    // with a plausible flat wall rather than NaN — a banner placed on it will
    // look wrong, which is the correct amount of wrong.
    const flat: StandFrame = {
      stand, widthM: 40, heightM: 16, slopeM: 24, minY: 2, maxY: 18, railY: 2, roofY: 27, ok: false,
      roofEdgeY: null,
      roofTie: () => null,
      pointAt: (a, v) => ({ x: (a - 0.5) * 40, y: 2 + clamp01(v) * 16, z: -60, rx: 1, rz: 0, ox: 0, oz: 1 }),
      normalAt: () => ({ nx: 0, ny: 0, nz: 1 }),
      surfaceGrid: () => ({ positions: new Float32Array(0), indices: new Uint32Array(0) }),
      blocks: [{ u0: 0, u1: 1, centerU: 0.5, widthM: 40 }],
      tiers: [{ v0: 0, v1: 1, slopeM: 24, rows: 30 }],
      widthAt: (a0, a1) => Math.abs(a1 - a0) * 40,
      slopeAt: (_a, _b, v0, v1) => Math.abs(v1 - v0) * 24,
    };
    return flat;
  }

  // Sort each column bottom-to-top and fill empty columns from their neighbours
  // so an aisle does not punch a hole in the surface.
  for (const c of cols) {
    const order = c.ys.map((_, k) => k).sort((a, b) => c.ys[a] - c.ys[b]);
    c.xs = order.map((k) => c.xs[k]);
    c.ys = order.map((k) => c.ys[k]);
    c.zs = order.map((k) => c.zs[k]);
  }
  for (let i = 0; i < COLS; i++) {
    if (cols[i].ys.length >= 2) continue;
    let lo = i - 1;
    let hi = i + 1;
    while (lo >= 0 && cols[lo].ys.length < 2) lo--;
    while (hi < COLS && cols[hi].ys.length < 2) hi++;
    const src = lo >= 0 ? cols[lo] : hi < COLS ? cols[hi] : null;
    if (src) cols[i] = { xs: src.xs.slice(), ys: src.ys.slice(), zs: src.zs.slice() };
  }

  // What stands in the seating, higher than the seats: the surface goes over it.
  if (map.proud && map.proud.length) {
    const a = cols[0];
    const b = cols[COLS - 1];
    const colW = a.xs.length && b.xs.length ? Math.hypot(b.xs[0] - a.xs[0], b.zs[0] - a.zs[0]) / (COLS - 1) : 2;
    for (let i = 0; i < COLS; i++) {
      for (const box of map.proud) cols[i] = liftOver(cols[i], box, colW, minY);
    }
  }

  /** Interpolate one column's (x,z) at an elevation. */
  const colAt = (c: Column, y: number): { x: number; z: number } => {
    const m = c.ys.length;
    if (m === 0) return { x: 0, z: 0 };
    if (m === 1 || y <= c.ys[0]) return { x: c.xs[0], z: c.zs[0] };
    if (y >= c.ys[m - 1]) return { x: c.xs[m - 1], z: c.zs[m - 1] };
    let k = 1;
    while (k < m - 1 && c.ys[k] < y) k++;
    const y0 = c.ys[k - 1];
    const y1 = c.ys[k];
    const t = y1 > y0 ? (y - y0) / (y1 - y0) : 0;
    return { x: c.xs[k - 1] + (c.xs[k] - c.xs[k - 1]) * t, z: c.zs[k - 1] + (c.zs[k] - c.zs[k - 1]) * t };
  };

  // Width along the front rail, measured around the curve rather than corner to
  // corner: on an end stand the chord is several metres short of the arc, and a
  // banner sized to the chord leaves a visible gap at both ends.
  let widthM = 0;
  let prev: { x: number; z: number } | null = null;
  for (let i = 0; i < COLS; i++) {
    const p = colAt(cols[i], minY);
    if (prev) widthM += Math.hypot(p.x - prev.x, p.z - prev.z);
    prev = p;
  }
  widthM *= COLS / (COLS - 1); // the samples are column centres, so add one gap

  const heightM = Math.max(1, maxY - minY);
  const railY = minY;
  const roofY = maxY + roofRise;

  const pointAt = (alongU: number, heightV: number): SurfacePoint => {
    const a = clamp01(alongU) * (COLS - 1);
    const i0 = Math.min(COLS - 1, Math.floor(a));
    const i1 = Math.min(COLS - 1, i0 + 1);
    const ft = a - i0;
    const y = minY + clamp01(heightV) * heightM;
    const p0 = colAt(cols[i0], y);
    const p1 = colAt(cols[i1], y);
    const x = p0.x + (p1.x - p0.x) * ft;
    const z = p0.z + (p1.z - p0.z) * ft;

    // Along-the-stand direction from the two bracketing columns; at the very
    // ends both are the same column, so step inward for the tangent.
    //
    // Widened until the pair is actually distinct. An empty column is filled
    // from its nearest populated neighbour, so two adjacent columns can be
    // copies of one another — and then the difference between them is zero,
    // the tangent is zero, and anything built along it collapses to a point.
    // On the little arena that is exactly what a hanging banner over the last
    // two blocks did: 33 m of sheet rendered as a 1.5 m sliver.
    const ja = Math.max(0, Math.min(COLS - 2, i0));
    let rx = 0;
    let rz = 0;
    let rl = 0;
    for (let w = 1; w < COLS && rl < 1e-6; w++) {
      const lo = Math.max(0, ja - w + 1);
      const hi = Math.min(COLS - 1, ja + w);
      const q0 = colAt(cols[lo], y);
      const q1 = colAt(cols[hi], y);
      rx = q1.x - q0.x;
      rz = q1.z - q0.z;
      rl = Math.hypot(rx, rz);
    }
    if (rl < 1e-6) {
      // A stand that is a single point in plan has no direction of its own;
      // take the one perpendicular to the radius so the frame stays usable.
      const rr = Math.hypot(x, z) || 1;
      rx = -z / rr;
      rz = x / rr;
      rl = 1;
    }
    rx /= rl;
    rz /= rl;

    // Out of the stand is toward the bowl's centre, which is the origin.
    const rad = Math.hypot(x, z) || 1;
    return { x, y, z, rx, rz, ox: -x / rad, oz: -z / rad };
  };

  // Filled in below, once `slopeAt` exists to measure it properly.
  const slopeM = heightM;

  const normalAt = (alongU: number, heightV: number): { nx: number; ny: number; nz: number } => {
    const dv = 0.02;
    const lo = pointAt(alongU, Math.max(0, heightV - dv));
    const hi = pointAt(alongU, Math.min(1, heightV + dv));
    const mid = pointAt(alongU, heightV);

    // Built in the vertical plane through the outward direction, rather than
    // as a cross product that has to be flipped afterwards.
    //
    // The cross product was flipped by a horizontal test, which says nothing
    // about its VERTICAL component — and on one ground in the catalogue that
    // component came out at -0.6 for eighty of eight hundred sample points.
    // A banner offset along a normal pointing DOWN goes down, so it sat three
    // metres inside the seating, and no check could see it because every one
    // of them was phrased in terms of the normal that put it there.
    //
    // Here it is a decomposition instead. The rake tangent has a vertical
    // part and a part along the outward direction; the normal is that pair
    // swapped, which is a rotation by a right angle in that plane. A vertical
    // wall gives a horizontal normal, a flat floor gives a vertical one, and
    // nothing in between can point into the ground.
    const ux = hi.x - lo.x;
    const uy = hi.y - lo.y;
    const uz = hi.z - lo.z;
    // How much of the rake runs along the outward direction. Negative on any
    // real stand: going up the terracing takes you away from the pitch.
    const outward = ux * mid.ox + uz * mid.oz;
    let nx = mid.ox * uy;
    let ny = -outward;
    let nz = mid.oz * uy;
    let nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-9) {
      return { nx: mid.ox, ny: 0, nz: mid.oz };
    }
    nx /= nl; ny /= nl; nz /= nl;

    // A surface a banner can lie on does not overhang. Where the seat map
    // produces one — a corner where the column binning folds back on itself
    // — the normal is tilted up until it does not, so the sheet is always
    // laid ON the stand rather than under it.
    const MIN_UP = 0.15;
    if (ny < MIN_UP) {
      ny = MIN_UP;
      const h = Math.hypot(nx, nz) || 1;
      const want = Math.sqrt(Math.max(0, 1 - MIN_UP * MIN_UP));
      nx = (nx / h) * want;
      nz = (nz / h) * want;
      nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
    }
    return { nx, ny, nz };
  };

  const surfaceGrid = (gc: number, gr: number): { positions: Float32Array; indices: Uint32Array } => {
    const positions = new Float32Array(gc * gr * 3);
    for (let r = 0; r < gr; r++) {
      for (let c = 0; c < gc; c++) {
        const p = pointAt(gc > 1 ? c / (gc - 1) : 0.5, gr > 1 ? r / (gr - 1) : 0.5);
        const o = (r * gc + c) * 3;
        // Lifted a little off the seats so a drag ray hits the surface rather
        // than sliding between two rows of seat boxes.
        positions[o] = p.x + p.ox * 0.4;
        positions[o + 1] = p.y + 0.6;
        positions[o + 2] = p.z + p.oz * 0.4;
      }
    }
    const indices = new Uint32Array((gc - 1) * (gr - 1) * 6);
    let k = 0;
    for (let r = 0; r < gr - 1; r++) {
      for (let c = 0; c < gc - 1; c++) {
        const a = r * gc + c;
        const b = a + 1;
        const d = a + gc;
        const e = d + 1;
        indices[k++] = a; indices[k++] = d; indices[k++] = b;
        indices[k++] = b; indices[k++] = d; indices[k++] = e;
      }
    }
    return { positions, indices };
  };

  // ---- blocks: the wedges of seating between the radial aisles -----------
  //
  // Found by looking for the gaps rather than by dividing the stand up, so an
  // unevenly laid-out ground still gets its real blocks. The binning has to be
  // fine: a 1.2 m aisle on a 133 m stand is under a percent of it, and at the
  // 56 columns the surface is built from it does not leave an empty bin.
  const BINS = 320 * span;
  const pop = new Int32Array(BINS);
  for (let i = 0; i < map.count; i++) {
    const u = map.uv[i * 2];
    const su = (((u - u0 + 1) % 1) / width);
    if (su < 0 || su >= 1) continue;
    pop[Math.min(BINS - 1, Math.floor(su * BINS))]++;
  }
  // "Empty" against the stand's own density, not against zero: the top of a
  // bin can catch a stray seat from the row above an aisle.
  let occupied = 0;
  for (let b = 0; b < BINS; b++) if (pop[b] > 0) occupied++;
  const mean = occupied > 0 ? n / occupied : 0;
  const gapAt = (b: number): boolean => pop[b] < mean * 0.25;

  const blocks: StandBlock[] = [];
  // Only on a ground of four separate stands. A stand that runs on round a
  // corner has the next stand's seats in its window, and the surface there
  // was never one to lay a banner on: finding its real blocks only offers
  // places that do not work (the sweep showed it, at Elland Road and Anfield).
  const grid = separateStands(map) ? alignedBlocks(map, u0, width, span) : null;
  if (grid) {
    for (const g of grid) blocks.push({ u0: g.u0, u1: g.u1, centerU: (g.u0 + g.u1) / 2, widthM: g.widthM });
  } else {
    let start = -1;
    for (let b = 0; b <= BINS; b++) {
      const solid = b < BINS && !gapAt(b);
      if (solid && start < 0) start = b;
      if (!solid && start >= 0) {
        const a0 = start / BINS;
        const a1 = b / BINS;
        // Ignore slivers: a couple of bins is noise, not a block.
        if (a1 - a0 > 0.012) {
          blocks.push({ u0: a0, u1: a1, centerU: (a0 + a1) / 2, widthM: (a1 - a0) * widthM });
        }
        start = -1;
      }
    }
  }
  // ---- drop the corner curls ---------------------------------------------
  //
  // A stand's ends are where its parameterisation is worst. On a ground with
  // a hard corner cut the last few metres of seating double back on
  // themselves in plan — the front rail of the Kingdom Arena's end stand runs
  // out to (66, -51), back to (61, -39), and only then forward along the
  // straight — and the gap detector faithfully reports those curls as blocks
  // three or four metres wide.
  //
  // They are not blocks. Nobody hangs a banner on four metres of doubled-back
  // corner, and every geometric check in the sweep failed on exactly them:
  // five metres of sheet standing clear of the terracing, because there is no
  // single sensible surface there to lie on. Offering a place that cannot
  // work is worse than not offering it.
  //
  // Judged against the stand's own blocks rather than an absolute: grounds in
  // the catalogue run from 15 m blocks to 29 m ones. A half-width block at a
  // stand boundary — the other half belongs to the next stand — is a real
  // place and survives this.
  if (blocks.length > 1) {
    const widths = blocks.map((b) => b.widthM).sort((x, y) => x - y);
    const median = widths[widths.length >> 1];
    // Counted seat to seat, a block is as narrow as the ground built it (a
    // dozen seats between two stairways, at Stamford Bridge); only the binned
    // count needs the absolute floor, against its own noise.
    const floorM = Math.max(grid ? 3 : 6, median * 0.4);
    const kept = blocks.filter((b) => b.widthM >= floorM);
    if (kept.length > 0) {
      blocks.length = 0;
      blocks.push(...kept);
    }
  }
  // A stand with no detectable aisles is still one block, not none.
  if (blocks.length === 0) blocks.push({ u0: 0, u1: 1, centerU: 0.5, widthM });

  // ---- tiers: read off the seat map, not guessed from a histogram ---------
  //
  // The first version of this looked for a horizontal band with no seats in
  // it, the way the blocks look for a vertical one. It found one tier on
  // every ground in the catalogue including the two-tier ones, because the
  // walkway between tiers is a few metres out of forty and the rows either
  // side of it are dense enough to smear across it. The seat map already
  // carries `tierOf`; there was never a reason to infer it.
  const tierLo: number[] = [];
  const tierHi: number[] = [];
  const rowLo: number[] = [];
  const rowHi: number[] = [];
  for (let i = 0; i < map.count; i++) {
    const u = map.uv[i * 2];
    const su = (((u - u0 + 1) % 1) / width);
    if (su < 0 || su >= 1) continue;
    const t = map.tierOf[i];
    const v = (map.pos3[i * 3 + 1] - minY) / Math.max(0.001, heightM);
    if (tierLo[t] === undefined || v < tierLo[t]) tierLo[t] = v;
    if (tierHi[t] === undefined || v > tierHi[t]) tierHi[t] = v;
    const r = map.rowOf[i];
    if (rowLo[t] === undefined || r < rowLo[t]) rowLo[t] = r;
    if (rowHi[t] === undefined || r > rowHi[t]) rowHi[t] = r;
  }
  const tiers: TierBand[] = [];
  for (let t = 0; t < tierLo.length; t++) {
    if (tierLo[t] === undefined) continue;
    tiers.push({
      v0: Math.max(0, tierLo[t]), v1: Math.min(1, tierHi[t]), slopeM: 0,
      rows: Math.max(1, rowHi[t] - rowLo[t] + 1),
    });
  }
  tiers.sort((a, b) => a.v0 - b.v0);
  if (tiers.length === 0) tiers.push({ v0: 0, v1: 1, slopeM: 0, rows: 1 });

  const widthAt = (a0: number, a1: number, heightV: number): number => {
    const lo = Math.min(a0, a1);
    const hi = Math.max(a0, a1);
    let len = 0;
    let prev = pointAt(lo, heightV);
    const steps = 48;
    for (let k = 1; k <= steps; k++) {
      const p = pointAt(lo + ((hi - lo) * k) / steps, heightV);
      len += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      prev = p;
    }
    return len;
  };

  // Thirty-two steps: fine enough to follow the bend where a two-tier stand
  // changes rake at the walkway, coarse enough not to start resolving
  // individual seats — which is where the measurement stops converging.
  const RAKE_STEPS = 32;
  const rakeAt = (alongU: number, v0: number, v1: number): number => {
    let len = 0;
    let p = pointAt(alongU, v0);
    let pr = Math.hypot(p.x, p.z);
    for (let k = 1; k <= RAKE_STEPS; k++) {
      const q = pointAt(alongU, v0 + ((v1 - v0) * k) / RAKE_STEPS);
      const qr = Math.hypot(q.x, q.z);
      len += Math.hypot(qr - pr, q.y - p.y);
      p = q;
      pr = qr;
    }
    return len;
  };
  const RAKE_SAMPLES = 7;
  const rakeBuf = new Float64Array(RAKE_SAMPLES);
  const slopeAt = (a0: number, a1: number, v0: number, v1: number): number => {
    const lo = Math.min(a0, a1);
    const hi = Math.max(a0, a1);
    for (let k = 0; k < RAKE_SAMPLES; k++) {
      rakeBuf[k] = rakeAt(lo + ((hi - lo) * k) / (RAKE_SAMPLES - 1), v0, v1);
    }
    rakeBuf.sort();
    return Math.max(0.5, rakeBuf[RAKE_SAMPLES >> 1]);
  };

  // The roof over this stand, as it is drawn (SeatMap.roofEdge).
  const edge = map.roofEdge;
  const roofTie = (alongU: number, x?: number, z?: number, y?: number): { x: number; y: number; z: number } | null => {
    if (!edge || !edge.length) return null;
    const p = pointAt(alongU, 0);
    const px = x ?? p.x;
    const pz = z ?? p.z;
    // Which way is back: square to the stand's front, over a dozen metres of
    // it. Not away from the middle of the pitch, which near the end of a
    // straight stand is a diagonal and finds the next stand's roof; and not
    // from the columns either side, which a gate box in the front rows turns.
    const du = Math.min(0.5, ROOF_TIE_BASE_M / Math.max(1, widthM));
    const a0 = pointAt(alongU - du, 0);
    const a1 = pointAt(alongU + du, 0);
    let tx = a1.x - a0.x;
    let tz = a1.z - a0.z;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-6) { tx = p.rx; tz = p.rz; } else { tx /= tl; tz /= tl; }
    let bx = tz;
    let bz = -tx;
    if (bx * p.ox + bz * p.oz > 0) { bx = -bx; bz = -bz; }
    let best = -1;
    let score = Infinity;
    for (let k = 0; k < edge.length; k += 3) {
      const dx = edge[k] - px;
      const dz = edge[k + 2] - pz;
      const side = Math.abs(dx * tx + dz * tz);
      if (side > ROOF_TIE_SIDE_M) continue;
      // Metres back into the stand; negative is out over the pitch.
      const back = dx * bx + dz * bz;
      if (back < -ROOF_TIE_FRONT_M || back > ROOF_TIE_BACK_M) continue;
      // The first roof steel met going back from the pitch, and of its points
      // the one most squarely behind.
      const s = back + side * 3;
      if (s < score) { score = s; best = k; }
    }
    // A roof lower than the seats in front of it is not one a sheet hangs from.
    if (best < 0 || edge[best + 1] < minY + ROOF_TIE_MIN_RISE_M) return null;
    const tie = { x: edge[best], y: edge[best + 1], z: edge[best + 2] };
    if (y === undefined) return tie;
    if (tie.y < y + ROPE_MIN_RISE_M) return null;
    // The seats under the rope: this column's rows, by how far back they are.
    const backOf = (qx: number, qz: number): number => (qx - p.x) * bx + (qz - p.z) * bz;
    const tieBack = backOf(tie.x, tie.z);
    const fromBack = backOf(px, pz);
    if (tieBack <= fromBack + 0.5) return tie; // straight up, or out over the pitch: nothing under it
    const V = 40;
    for (let j = 0; j <= V; j++) {
      const q = pointAt(alongU, j / V);
      const d = backOf(q.x, q.z);
      if (d <= fromBack || d >= tieBack) continue;
      const ropeY = y + ((tie.y - y) * (d - fromBack)) / (tieBack - fromBack);
      if (ropeY < q.y + ROPE_CLEAR_M) return null;
    }
    return tie;
  };
  let roofEdgeY: number | null = null;
  if (edge && edge.length) {
    let low = Infinity;
    let found = 0;
    const N = 16;
    for (let i = 0; i <= N; i++) {
      // The stand's own length: its last few metres either end are the corner,
      // where the roof found may be the next stand's.
      const t = roofTie(0.15 + (0.7 * i) / N);
      if (!t) continue;
      found++;
      if (t.y < low) low = t.y;
    }
    // Roofed if most of it is: a run that stops short of one end still covers the stand.
    if (found * 2 > N) roofEdgeY = low;
  }

  const frame: StandFrame = {
    stand, widthM, heightM, slopeM, minY, maxY, railY, roofY, ok: true, roofEdgeY, roofTie,
    pointAt, normalAt, surfaceGrid, blocks, tiers, widthAt, slopeAt,
  };
  // The stand's own rake, on the same convergent measure everything else uses.
  frame.slopeM = slopeAt(0, 1, 0, 1);
  // Each tier's rake, measured the same way.
  for (const t of tiers) t.slopeM = slopeAt(0, 1, t.v0, t.v1);
  return frame;
}

/** A roof edge counts as behind a point if it is no further to the side than this (the edge's points are a metre apart). */
const ROOF_TIE_SIDE_M = 1.6;
/** Half the length of stand front a rope's direction is squared to. */
const ROOF_TIE_BASE_M = 6;
/** How far out over the pitch, and how far back, a roof edge may be and still be this stand's. The stand opposite is further than either. */
const ROOF_TIE_FRONT_M = 10;
const ROOF_TIE_BACK_M = 90;
/** A leading edge has to be this far above the front row to hang anything from. */
const ROOF_TIE_MIN_RISE_M = 4;
/** A rope goes up by at least this much, and passes this far over the seats, or it is not a rope. */
const ROPE_MIN_RISE_M = 0.5;
const ROPE_CLEAR_M = 0.6;

/**
 * The part of the perimeter a stand's frame is built over.
 *
 * A quarter of it, starting at the stand's corner, on any ground whose
 * seating runs round its corners: exactly what this file always used.
 *
 * A ground of four separate stands is not cut in quarters, though. Its side
 * stands are longer than its ends, so a quarter of the perimeter gave an end
 * stand the tails of both side stands as well (their rows, their height,
 * their gallery) and cut the last few metres off each side stand. Every
 * banner on such a ground was laid on that mixture. Where the seating stops
 * at a corner (nothing at all for some metres, in any tier) the stand ends
 * where its seats end, and the frame is built over exactly that.
 */
function standWindow(map: SeatMap, stand: 0 | 1 | 2 | 3, span: number): { u0: number; width: number } {
  const plain = { u0: standU0(stand), width: 0.25 * span };
  if (span >= 4) return plain;
  const e = standEdges(map);
  const last = (stand + span - 1) % 4;
  if (e.lo[stand] === null && e.hi[last] === null) return plain;
  const from = e.lo[stand] ?? standU0(stand);
  const to = e.hi[last] ?? standU0(((last + 1) % 4) as 0 | 1 | 2 | 3);
  const width = (to - from + 1) % 1;
  return width > 0.02 ? { u0: from, width } : plain;
}

/** Four stands, each ending at a bare corner: no seat of one is in the quarter of another. */
function separateStands(map: SeatMap): boolean {
  return standEdges(map).lo[0] !== null;
}

/** How near a stand's corner the seating has to stop for the stand to end there, as a perimeter fraction. */
const CORNER_REACH = 0.07;
/** How much of the perimeter has to be bare for it to be a corner and not a stairway or a tunnel. */
const CORNER_BARE = 0.0137;
const EDGE_BINS = 1024;
const EDGE_CACHE = new WeakMap<SeatMap, { lo: (number | null)[]; hi: (number | null)[] }>();

/** Where each stand's seats start and end, for the stands that stop at a bare corner; null where the seating carries on. */
function standEdges(map: SeatMap): { lo: (number | null)[]; hi: (number | null)[] } {
  const hit = EDGE_CACHE.get(map);
  if (hit) return hit;
  const pop = new Uint8Array(EDGE_BINS);
  for (let i = 0; i < map.count; i++) pop[Math.min(EDGE_BINS - 1, Math.floor(map.uv[i * 2] * EDGE_BINS))] = 1;
  const out = { lo: [null, null, null, null] as (number | null)[], hi: [null, null, null, null] as (number | null)[] };
  const reach = Math.ceil(CORNER_REACH * EDGE_BINS);
  for (let s = 0; s < 4; s++) {
    // The corner where stand s starts and the one before it ends.
    const q = Math.round(standU0(s as 0 | 1 | 2 | 3) * EDGE_BINS);
    let best = -1;
    let bestLen = 0;
    let b = q - reach;
    while (b <= q + reach) {
      if (pop[((b % EDGE_BINS) + EDGE_BINS) % EDGE_BINS]) { b++; continue; }
      // A bare run: followed out to both its ends, even past the reach.
      let a0 = b;
      let a1 = b;
      while (a0 - 1 > b - EDGE_BINS && !pop[(((a0 - 1) % EDGE_BINS) + EDGE_BINS) % EDGE_BINS]) a0--;
      while (a1 + 1 < b + EDGE_BINS && !pop[(((a1 + 1) % EDGE_BINS) + EDGE_BINS) % EDGE_BINS]) a1++;
      if (a1 - a0 + 1 > bestLen) { bestLen = a1 - a0 + 1; best = (a0 + a1 + 1) / 2; }
      b = a1 + 1;
    }
    if (best < 0 || bestLen < CORNER_BARE * EDGE_BINS) continue;
    // The last seat before the bare run and the first one after it, exactly.
    const mid = (((best / EDGE_BINS) % 1) + 1) % 1;
    let below = -Infinity;
    let above = Infinity;
    for (let i = 0; i < map.count; i++) {
      const d = ((map.uv[i * 2] - mid + 1.5) % 1) - 0.5;
      if (d < 0) { if (d > below) below = d; } else if (d < above) above = d;
    }
    if (!isFinite(below) || !isFinite(above)) continue;
    // Half a seat past the seat's centre, so the end seat is inside its stand.
    const pad = 0.0005;
    out.hi[(s + 3) % 4] = (mid + below + pad + 1) % 1;
    out.lo[s] = (mid + above - pad + 1) % 1;
  }
  // All four corners or none. A ground with one open corner is still a bowl
  // round the other three, and trimming one end of one stand moved every
  // place along it without making its surface any better.
  // And four stands that are there: at a three-sided ground (Vallecas) the
  // "stand" on the open side runs from the last seat of one neighbour round
  // to the first of the other, most of the way round the ground.
  const real = (s: number): boolean => {
    const a = out.lo[s];
    const b = out.hi[s];
    if (a === null || b === null) return false;
    const w = (b - a + 1) % 1;
    return w > 0.02 && w < 0.25 + 2 * CORNER_REACH;
  };
  if (![0, 1, 2, 3].every(real)) {
    out.lo = [null, null, null, null];
    out.hi = [null, null, null, null];
  }
  EDGE_CACHE.set(map, out);
  return out;
}

/**
 * How high the surface is taken over a box, against the box's top.
 *
 * A sheet stands off the surface by the height of the cards held up under it
 * (1.3 m at the least), measured along the surface's own normal. On the flat
 * of a roof that is straight up; on the ramp up to the roof it leans, and
 * gives three fifths of it in height. So the surface is taken to 0.3 m over
 * the top less that three fifths, and the sheet clears the top everywhere.
 */
const PROUD_SUPPORT_M = 1.3;
const PROUD_CLEAR_M = 0.3;
const PROUD_LEAN = 0.6;
/** The steepest the ramp up to a box may be, rise over run: past this the sheet's own stand-off stops lifting it. */
const PROUD_RAMP = 1.3;

/**
 * A column of the stand, taken over a structure that stands in it.
 *
 * The surface is the seats, and a gate box or a tunnel portal is not a seat:
 * it stands up out of the terracing, as much as three metres at its front. A
 * sheet laid on the seats alone is cut by it, the box's roof and railing
 * coming through the artwork. So where a column runs through such a box the
 * surface ramps up to its front edge, runs level across its top and meets the
 * rows behind where they come up to that level: the shape a sheet pulled
 * over it takes.
 *
 * A ramp and not a wall. A banner's rows are spaced by height, so a level
 * roof falls between two of them and a wall up to it gets every row but the
 * one that matters: the sheet then runs straight from the foot of the wall to
 * the seats behind the box, through its roof. Up a ramp the rows are spread
 * along it and the last of them is at the roof's edge.
 *
 * A column that never reaches the box, or a box lower than the cards held up
 * round it, is left as it was.
 */
function liftOver(
  c: Column,
  box: { x0: number; x1: number; z0: number; z1: number; top: number },
  colW: number,
  floorY: number,
): Column {
  const m = c.ys.length;
  if (m < 2) return c;
  const level = box.top + PROUD_CLEAR_M - PROUD_SUPPORT_M * PROUD_LEAN;
  // Which way the column runs back up the stand, and so which way is along it.
  let dx = c.xs[m - 1] - c.xs[0];
  let dz = c.zs[m - 1] - c.zs[0];
  const dl = Math.hypot(dx, dz);
  if (dl < 1e-6) return c;
  dx /= dl;
  dz /= dl;
  const alongPad = colW * 0.5 + 0.3;
  const backPad = 0.35;
  const sideways = Math.abs(dx) < Math.abs(dz);
  const x0 = box.x0 - (sideways ? alongPad : backPad);
  const x1 = box.x1 + (sideways ? alongPad : backPad);
  const z0 = box.z0 - (sideways ? backPad : alongPad);
  const z1 = box.z1 + (sideways ? backPad : alongPad);

  // The column as a line up the stand: metres back from its first row, and
  // the height there. The box is the stretch of that line it stands on.
  let sa = -Infinity;
  let sb = Infinity;
  for (const [p, d, lo, hi] of [[c.xs[0], dx, x0, x1], [c.zs[0], dz, z0, z1]] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return c;
      continue;
    }
    const ta = (lo - p) / d;
    const tb = (hi - p) / d;
    sa = Math.max(sa, Math.min(ta, tb));
    sb = Math.min(sb, Math.max(ta, tb));
  }
  if (!(sb > sa) || !isFinite(sa) || !isFinite(sb)) return c;
  const ss = c.xs.map((x, k) => (x - c.xs[0]) * dx + (c.zs[k] - c.zs[0]) * dz);
  // Only a box that stands in these rows: the line carried on forward crosses
  // the pitch and meets the boxes of the stand opposite, which are not ours.
  if (sa > ss[m - 1] - 1 || sb < ss[0] - 1) return c;
  // The seats' own height along the line; in front of the first row, the
  // stand's rake carried on down to the level of its lowest seat.
  const rake = Math.max(0.05, (c.ys[m - 1] - c.ys[0]) / Math.max(0.5, ss[m - 1] - ss[0]));
  const seatY = (s: number): number => {
    if (s <= ss[0]) return Math.max(floorY, c.ys[0] - rake * (ss[0] - s));
    if (s >= ss[m - 1]) return c.ys[m - 1];
    let k = 1;
    while (k < m - 1 && ss[k] < s) k++;
    const t = ss[k] > ss[k - 1] ? (s - ss[k - 1]) / (ss[k] - ss[k - 1]) : 0;
    return c.ys[k - 1] + (c.ys[k] - c.ys[k - 1]) * t;
  };
  if (level <= seatY(sa)) return c;
  // Something in the seating is lower than the stand it is in. A building
  // taller than the back row is behind the stand or over it (a VIP block, a
  // media tower), and nothing is laid over that.
  if (box.top > c.ys[m - 1] + 1.5) return c;

  // Where the ramp leaves the seats: far enough in front of the box to be no
  // steeper than PROUD_RAMP. Walked forward a little at a time, because the
  // ground it starts from is itself a slope, and then a level floor.
  let sr = sa;
  for (let k = 0; k < 400; k++) {
    sr -= 0.05;
    if ((level - seatY(sr)) / (sa - sr) <= PROUD_RAMP) break;
  }
  // Where the rows behind come up to the roof's level again.
  let sc = sb;
  if (seatY(sb) > level) {
    sc = sa;
    while (sc < sb && seatY(sc) < level) sc += 0.05;
  } else {
    while (sc < ss[m - 1] && seatY(sc) < level) sc += 0.05;
  }

  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const at = (s: number, y: number): void => {
    xs.push(c.xs[0] + dx * s);
    ys.push(y);
    zs.push(c.zs[0] + dz * s);
  };
  for (let k = 0; k < m && ss[k] < sr; k++) { xs.push(c.xs[k]); ys.push(c.ys[k]); zs.push(c.zs[k]); }
  at(sr, seatY(sr));
  at(sa, level);
  // A hair of a rise across the roof, so its far edge is the higher of the two and the column still only climbs.
  at(sc, level + 0.001);
  for (let k = 0; k < m; k++) {
    if (ss[k] <= sc) continue;
    xs.push(c.xs[k]);
    ys.push(Math.max(c.ys[k], level + 0.002));
    zs.push(c.zs[k]);
  }
  return { xs, ys, zs };
}

/**
 * The blocks of a stand whose seats stand in line, row behind row.
 *
 * Counting seats in bins finds the stairways of a curved stand, where every
 * row's seats fall somewhere a little different. It cannot find them on a
 * straight stand: there every row puts its seats at the very same places, so
 * a bin narrower than a seat is simply empty wherever it falls between two of
 * them, in every row at once. Al-Zawraa's side stand (seats 0.36 m apart,
 * bins 0.30 m) read as dozens of "blocks" a metre and a half wide with a
 * stairway every sixth bin, and banners were sized and placed on those.
 *
 * So a straight stand is read seat to seat instead. Two seats of a row next
 * to each other have seating between them; two with a stairway between them
 * are further apart than the row's seats are, and have not. A place across
 * the stand that most of its rows leave bare is a stairway, and a block is
 * what lies between two.
 *
 * Returns null for any stand whose seats do not line up, which is every
 * curved one: those keep the count they always had.
 */
function alignedBlocks(map: SeatMap, u0: number, width: number, span: number): { u0: number; u1: number; widthM: number }[] | null {
  const rows = new Map<number, number[]>();
  const sus: number[] = [];
  let n = 0;
  for (let i = 0; i < map.count; i++) {
    const su = (((map.uv[i * 2] - u0 + 1) % 1) / width);
    if (su < 0 || su >= 1) continue;
    const key = map.tierOf[i] * 65536 + map.rowOf[i];
    let r = rows.get(key);
    if (!r) { r = []; rows.set(key, r); }
    r.push(sus.length);
    sus.push(su, map.pos3[i * 3], map.pos3[i * 3 + 2]);
    n++;
  }
  if (n < 64) return null;
  for (const r of rows.values()) r.sort((p, q) => sus[p] - sus[q]);

  // Do the seats stand in line? Take each row against the row behind it: on
  // a straight stand nearly every seat has one directly behind, and on a
  // curved one only the few that happen to.
  let behind = 0;
  let asked = 0;
  for (const [key, r] of rows) {
    const next = rows.get(key + 1);
    if (!next || r.length < 3 || next.length < 3) continue;
    const step = (sus[r[r.length - 1]] - sus[r[0]]) / (r.length - 1);
    let j = 0;
    for (let k = 0; k < r.length; k++) {
      const su = sus[r[k]];
      while (j + 1 < next.length && Math.abs(sus[next[j + 1]] - su) <= Math.abs(sus[next[j]] - su)) j++;
      if (Math.abs(sus[next[j]] - su) < step * 0.12) behind++;
      asked++;
    }
  }
  if (asked < 32 || behind < asked * 0.6) return null;

  const FINE = 4096 * span;
  const read = (): { u0: number; u1: number; widthM: number }[] | null => {
    const cover = new Float32Array(FINE + 1);
    const steps: number[] = [];
    const pitches: number[] = [];
    for (const r of rows.values()) {
      if (r.length < 2) continue;
      // In metres, seat to seat: a seat's place round the perimeter is only as
      // fine as the plan curve it was read off, and two seats can share one.
      const gaps: number[] = [];
      for (let k = 1; k < r.length; k++) gaps.push(Math.hypot(sus[r[k] + 1] - sus[r[k - 1] + 1], sus[r[k] + 2] - sus[r[k - 1] + 2]));
      const sorted = gaps.slice().sort((p, q) => p - q);
      const step = sorted[sorted.length >> 1];
      if (!(step > 0)) continue;
      pitches.push(step);
      // The same step across the window: taken between seats that are neighbours.
      const near: number[] = [];
      for (let k = 1; k < r.length; k++) if (gaps[k - 1] <= step * 1.7) near.push(sus[r[k]] - sus[r[k - 1]]);
      near.sort((p, q) => p - q);
      if (near.length) steps.push(near[near.length >> 1]);
      for (let k = 1; k < r.length; k++) {
        if (gaps[k - 1] > step * 1.7) continue;
        cover[Math.floor(sus[r[k - 1]] * FINE)] += 1;
        cover[Math.floor(sus[r[k]] * FINE) + 1] -= 1;
      }
    }
    if (steps.length === 0) return null;
    steps.sort((p, q) => p - q);
    pitches.sort((p, q) => p - q);
    const half = steps[steps.length >> 1] / 2;
    // Metres for each step across the window: a block's width is its seats.
    const metres = half > 0 ? pitches[pitches.length >> 1] / (half * 2) : 0;
    let run = 0;
    let sum = 0;
    let filled = 0;
    const depth = new Float32Array(FINE);
    for (let b = 0; b < FINE; b++) {
      run += cover[b];
      depth[b] = run;
      if (run > 0) { sum += run; filled++; }
    }
    if (filled === 0) return null;
    const floor = (sum / filled) * 0.25;
    const out: { u0: number; u1: number; widthM: number }[] = [];
    let start = -1;
    for (let b = 0; b <= FINE; b++) {
      const solid = b < FINE && depth[b] >= floor;
      if (solid && start < 0) start = b;
      if (!solid && start >= 0) {
        // From the middle of the first seat to the middle of the last, and half a seat more each side.
        const a0 = clamp01(start / FINE - half);
        const a1 = clamp01(b / FINE + half);
        if (a1 - a0 > 0.012) out.push({ u0: a0, u1: a1, widthM: (a1 - a0) * metres });
        start = -1;
      }
    }
    return out.length ? out : null;
  };

  // One block or none means no stairway runs the whole height of the stand
  // (its tiers have theirs in different places, as at the Kingdom Arena):
  // nothing is learnt here, and the stand keeps the count it always had.
  const all = read();
  return all && all.length > 1 ? all : null;
}

/**
 * Where a drag lands, in stand coordinates.
 *
 * Inverting `pointAt` analytically would mean inverting a superellipse; a
 * search over the same grid the surface is drawn from is exact enough (the
 * refine step lands inside a tenth of a column) and cannot disagree with the
 * geometry the user is looking at, which an analytic inverse eventually would.
 */
export function nearestOnFrame(frame: StandFrame, x: number, y: number, z: number): { alongU: number; heightV: number } {
  let bestU = 0.5;
  let bestV = 0.5;
  let bestD = Infinity;
  const COARSE = 40;
  for (let i = 0; i <= COARSE; i++) {
    for (let j = 0; j <= 16; j++) {
      const u = i / COARSE;
      const v = j / 16;
      const p = frame.pointAt(u, v);
      const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        bestU = u;
        bestV = v;
      }
    }
  }
  // Two refinement passes, each an order of magnitude finer.
  let step = 1 / COARSE;
  for (let pass = 0; pass < 2; pass++) {
    step /= 5;
    for (let i = -5; i <= 5; i++) {
      for (let j = -5; j <= 5; j++) {
        const u = clamp01(bestU + i * step);
        const v = clamp01(bestV + j * step * 2.5);
        const p = frame.pointAt(u, v);
        const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
        if (d < bestD) {
          bestD = d;
          bestU = u;
          bestV = v;
        }
      }
    }
  }
  return { alongU: bestU, heightV: bestV };
}
