import type { RoofCoverage, RoofRun, StadiumTemplate, StandGap, StandSide } from './types';
import { curveSampler } from './venueDetails';
import { alongOf, gapHalfPlanes, SIDE_U } from './standSpans';
import { standIndexOfU } from './tifoSpec';

/**
 * Where a ground's roofs end over the pitch: the underside of every leading
 * edge, as points in world metres.
 *
 * Asked by the banner rig. A banner flown on ropes is tied to the front of
 * the roof, and its top cannot be higher than that; both were worked out from
 * a guess (the top row plus nine metres), so ropes ended above the roof or
 * went through it. This is the roof as it is drawn: the slab every bowl has
 * (render/simulator/roof.ts) and the runs a real ground lists
 * (StadiumTemplate.roofs, render/simulator/grounds.ts), from the same numbers.
 *
 * No Three.js here, so the seat map can carry the result and a stand's frame
 * can be asked without a scene.
 */

type Sampler = ReturnType<typeof curveSampler>;

/** The slab roof's shape where a template does not say (roof.ts adds its colours and overhang). */
export const ROOF_SHAPE_DEFAULTS = {
  coverage: 'ring' as RoofCoverage,
  reach: 0.5,
  rise: 6,
  slope: 2,
  thickness: 1.2,
};

/** The u range of one side between along = from and along = to, on the line at offset r. */
export function sideRange(at: Sampler, side: StandSide, r: number, from: number, to: number): [number, number] {
  const c = SIDE_U[side];
  const lo = c - 0.2;
  const hi = c + 0.2;
  // Along decreases with u on the north and west sides, increases on the south and east.
  const alongAt = (u: number): number => {
    const q = at(u, r);
    return alongOf(side, q.x, q.z);
  };
  const solve = (target: number): number => {
    let a = lo;
    let b = hi;
    const fa = alongAt(a) - target;
    for (let i = 0; i < 50; i++) {
      const m = (a + b) / 2;
      const fm = alongAt(m) - target;
      if ((fm >= 0) === (fa >= 0)) a = m;
      else b = m;
    }
    return (a + b) / 2;
  };
  // Clamp the targets to what the quarter actually spans.
  const span = [alongAt(lo), alongAt(hi)];
  const mn = Math.min(...span) + 0.01;
  const mx = Math.max(...span) - 0.01;
  const u0 = solve(Math.max(mn, Math.min(mx, from)));
  const u1 = solve(Math.max(mn, Math.min(mx, to)));
  return u0 < u1 ? [u0, u1] : [u1, u0];
}

/**
 * A sampler along one straight side (TierSpec.straight): u runs 0..1 from
 * along = from to along = to, and the offset is out from the plan's side line.
 */
export function straightSampler(template: StadiumTemplate, side: StandSide, from: number, to: number): Sampler {
  const { a, b } = template.plan;
  return (u: number, off: number) => {
    const along = from + (to - from) * u;
    if (side === 'north') return { x: along, z: b + off, nx: 0, nz: 1 };
    if (side === 'south') return { x: along, z: -(b + off), nx: 0, nz: -1 };
    if (side === 'east') return { x: a + off, z: along, nx: 1, nz: 0 };
    return { x: -(a + off), z: along, nx: -1, nz: 0 };
  };
}

/** Is a plan point inside any of these gaps (a ring run's `omit`)? */
export function inAnyGap(template: StadiumTemplate, gaps: StandGap[] | undefined, r: number, x: number, z: number): boolean {
  if (!gaps?.length) return false;
  return gaps.some((g) => gapHalfPlanes(g, template.plan, r).every((h) => h[0] * x + h[1] * z + h[2] >= 0));
}

/** How much a run's arch (RoofRun.arch) lifts it over the plan point (bx, bz) of its back line. */
export function archLift(run: RoofRun, bx: number, bz: number): number {
  const ar = run.arch;
  if (!ar) return 0;
  // Over the middle of one side: measured along that side, on that side only.
  const onSide = ar.side === 'north' ? bz > 0 : ar.side === 'south' ? bz < 0 : ar.side === 'east' ? bx > 0 : bx < 0;
  const al = alongOf(ar.side, bx, bz);
  const deep = ar.side === 'north' || ar.side === 'south' ? Math.abs(bz) > Math.abs(bx) * 0.3 : Math.abs(bx) > Math.abs(bz) * 0.3;
  return onSide && deep && Math.abs(al) < ar.halfLength ? ar.rise * Math.cos((Math.PI / 2) * (al / ar.halfLength)) ** 2 : 0;
}

/** Points along a ring are this far apart at most, metres: what `roofTie` in the stand frame relies on. */
export const ROOF_EDGE_STEP_M = 1;

/** The slab roof's leading edge (roof.ts), from the numbers stands.ts hands it. */
function slabEdge(template: StadiumTemplate, at: Sampler, perimeter: number, out: number[]): void {
  const cfg = { ...ROOF_SHAPE_DEFAULTS, ...(template.roof ?? {}) };
  if (cfg.coverage === 'none') return;
  // The top ring tier: the one stands.ts builds last, and the roof sits on.
  let backRadial = 0;
  let backY = 0;
  let depth = 0;
  for (const tier of template.tiers) {
    if (tier.stands) continue;
    const rakeTan = Math.tan((tier.rakeDeg * Math.PI) / 180);
    const lastRow = Math.max(1, tier.rows - 1);
    const frontRadial = tier.baseOffset - tier.rowDepth * 0.5;
    backRadial = tier.baseOffset + lastRow * tier.rowDepth + tier.rowDepth * 0.5;
    backY = tier.baseElevation + lastRow * tier.rowDepth * rakeTan + tier.rowDepth * rakeTan * 0.5;
    depth = backRadial - frontRadial;
  }
  if (depth <= 0) return;
  const r = backRadial - Math.max(0, Math.min(1, cfg.reach)) * depth;
  const y = backY + cfg.rise - cfg.slope - Math.max(0.2, cfg.thickness);
  const want = cfg.coverage === 'ring' ? null
    : cfg.coverage === 'sides' ? [0, 2]
      : cfg.coverage === 'ends' ? [1, 3]
        : [['east', 'north', 'west', 'south'].indexOf(cfg.coverage)];
  const cut = template.cornerCut ?? 0;
  const { a, b } = template.plan;
  const n = Math.max(240, Math.ceil(perimeter / ROOF_EDGE_STEP_M));
  for (let i = 0; i < n; i++) {
    const u = i / n;
    if (want && !want.includes(standIndexOfU(u))) continue;
    if (cut > 0) {
      // A box arena's open corners: the same test the shell and the seats use.
      const q = at(u, 0);
      if (Math.abs(q.x) / a > cut && Math.abs(q.z) / b > cut) continue;
    }
    const p = at(u, r);
    out.push(p.x, y, p.z);
  }
}

/** One listed run's leading edge (grounds.ts). */
function runEdge(template: StadiumTemplate, run: RoofRun, curve: Sampler, perimeter: number, out: number[]): void {
  let at = curve;
  let u0 = 0;
  let u1 = 1;
  let length = perimeter;
  if (run.straight && run.side) {
    const from = run.from ?? -50;
    const to = run.to ?? 50;
    at = straightSampler(template, run.side, from, to);
    length = Math.abs(to - from);
  } else if (run.side) {
    [u0, u1] = sideRange(curve, run.side, run.back, run.from ?? -1e4, run.to ?? 1e4);
    length = perimeter * (u1 - u0);
  }
  const ring = !run.side;
  const n = Math.max(8, Math.ceil(length / ROOF_EDGE_STEP_M));
  for (let i = 0; i <= n; i++) {
    if (ring && i === n) break;
    const u = u0 + ((u1 - u0) * i) / n;
    const b = at(u, run.back);
    if (ring && inAnyGap(template, run.omit, run.back, b.x, b.z)) continue;
    const f = at(u, run.front);
    out.push(f.x, run.frontY + archLift(run, b.x, b.z), f.z);
  }
}

/**
 * Every roof's leading edge: x, y, z triples, y the underside. Empty for a
 * ground with no roof at all.
 */
export function roofEdgePoints(template: StadiumTemplate): Float32Array {
  const curve = curveSampler(template);
  let perimeter = 0;
  let prev = curve(0, 0);
  for (let i = 1; i <= 256; i++) {
    const q = curve(i / 256, 0);
    perimeter += Math.hypot(q.x - prev.x, q.z - prev.z);
    prev = q;
  }
  // The edge is further out than the plan curve, so a little longer: sample finer.
  perimeter *= 1.5;
  const out: number[] = [];
  slabEdge(template, curve, perimeter, out);
  for (const run of template.roofs ?? []) runEdge(template, run, curve, perimeter, out);
  return new Float32Array(out);
}
