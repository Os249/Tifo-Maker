import * as THREE from 'three';
import { runSync, type Steps } from './steps';
import type { StadiumTemplate } from '../../core/types';

/**
 * Aramco Stadium, Khobar — the shell around the generated bowl.
 *
 * Built from the opening-day drone photographs (December 2026: one from
 * straight above, one from the south-west over the park) and the stadium's
 * own pictures:
 *
 *   - THE SAILS. Eighteen white sails wrap the whole building, wall and roof
 *     in one piece. Each starts at the oval opening over the pitch, leaving it
 *     almost along its edge, swings round as it comes down (the whirlpool the
 *     photograph from above shows), bulges out widest about a third of the way
 *     up and tucks back in to a rounded foot. Every sail lies over the next
 *     one like a shingle, its raised edge standing a few metres clear.
 *   - THE SEAMS. Under each raised edge there is a strip of dark glazing (the
 *     stepped dark lines in the photograph from above), and on the inside a
 *     white steel fin that carries the sail.
 *   - THE FEET. The sails stop short of the deck between their feet, leaving
 *     the pointed glazed openings round the base that people walk in through.
 *     A dark glass drum stands behind them.
 *   - THE PODIUM. The building stands on a raised deck wider than the shell,
 *     with a shaded colonnade under its edge.
 *   - THE OPENING. An oval ring, wider along the pitch than across it.
 *
 * Every dimension is taken from the template's plan, so the shell follows the
 * seats. Shell only: nothing here moves a seat.
 */

type Trash = { dispose(): void };

export interface AramcoBuild {
  object: THREE.Group;
  disposables: Trash[];
}

export interface AramcoFrame {
  /** Number of sails. */
  N: number;
  /** The opening: half-length (along the pitch) and half-width. */
  OA: number;
  OB: number;
  /** The shell at its widest. */
  WA: number;
  WB: number;
  /** Heights: the opening, the widest line, the feet, the podium deck. */
  Y_TOP: number;
  Y_WIDE: number;
  Y_FOOT: number;
  Y_DECK: number;
}

/** The shell's dimensions, from the template's plan. Pure. */
export function aramcoFrame(template: StadiumTemplate): AramcoFrame {
  const { a, b } = template.plan;
  return {
    N: 18,
    // From the photograph straight above, scaled on the pitch markings: the
    // opening clears the goal lines by about 12 m and the touchlines by 20 m,
    // and the shell is about 2.25 times as wide as the opening.
    OA: a + 1.5,
    OB: b + 11.5,
    WA: a + 82,
    WB: b + 84,
    Y_TOP: 54,
    Y_WIDE: 24,
    Y_FOOT: 9.6,
    Y_DECK: 8.6,
  };
}

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** How far down the shell the widest line is (0 the opening, 1 the foot). */
const WIDE_AT = 0.78;
/** The feet tuck in by this much under the widest line (m). */
const TUCK = 7;
/** The swing of a sail between the opening and the ground (radians). */
const TWIST = 0.62;
/** The raised edge stands this far clear of the sail under it (m). */
const LIFT = 2.6;

/**
 * The shell's section: for `psi` 0 (the opening) to 1 (the foot), how far out
 * from the opening it is (`out`, metres past the opening along the long axis:
 * the short axis is scaled to it) and how high.
 */
function section(f: AramcoFrame, psi: number): { g: number; tuck: number; y: number } {
  if (psi <= WIDE_AT) {
    const t = (psi / WIDE_AT) * (Math.PI / 2);
    // A full dome: nearly flat by the opening, steep at the sides.
    const n = 3;
    return { g: Math.pow(Math.sin(t), 2 / n), tuck: 0, y: f.Y_WIDE + (f.Y_TOP - f.Y_WIDE) * Math.pow(Math.cos(t), 2 / n) };
  }
  const s = (psi - WIDE_AT) / (1 - WIDE_AT);
  return { g: 1, tuck: TUCK * s * s, y: f.Y_WIDE - (f.Y_WIDE - f.Y_FOOT) * s };
}

/** A point on the shell: angle round, `psi` down, `d` metres off the surface (outward). */
export function aramcoPoint(f: AramcoFrame, phi: number, psi: number, d: number): [number, number, number] {
  const c = section(f, psi);
  const e = 0.004;
  const p0 = section(f, Math.max(0, psi - e));
  const p1 = section(f, Math.min(1, psi + e));
  const span = f.WA - f.OA;
  const dr = (p1.g - p0.g) * span - (p1.tuck - p0.tuck);
  const dy = p1.y - p0.y;
  const L = Math.hypot(dr, dy) || 1;
  // Outward normal in the section: the section runs out and down.
  const nr = -dy / L;
  const ny = dr / L;
  const ra = f.OA + (f.WA - f.OA) * c.g - c.tuck + d * nr;
  const rb = f.OB + (f.WB - f.OB) * c.g - c.tuck + d * nr;
  return [ra * Math.cos(phi), c.y + d * ny, rb * Math.sin(phi)];
}

/** The seam between sail k-1 and sail k, at `psi`: the angle round. */
function seamAngle(f: AramcoFrame, k: number, s: number, psi: number): number {
  // Seen from above, a seam swings anticlockwise as it runs out from the opening.
  return ((k + s) / f.N) * Math.PI * 2 - TWIST * (1 - Math.pow(1 - psi, 2.2));
}

/** How far a sail's surface stands off the section at (s across, psi down). */
function standOff(s: number, psi: number): number {
  const fade = 0.15 + 0.85 * smooth(0, 0.4, psi);
  const pillow = (1.0 + 3.4 * psi) * Math.sin(Math.PI * s);
  return fade * (LIFT * s * s + pillow);
}

/** Where a sail ends at the bottom: the middle reaches the foot, the edges stop short. */
function footAt(s: number): number {
  return 1 - 0.21 * Math.pow(Math.abs(2 * s - 1), 2.2);
}

export function buildAramco(template: StadiumTemplate, shadows: boolean): AramcoBuild {
  return runSync(buildAramcoSteps(template, shadows));
}

/** buildAramco in steps, one a part of the building: the sails, the seams, the base. */
export function* buildAramcoSteps(template: StadiumTemplate, shadows: boolean): Steps<AramcoBuild> {
  const group = new THREE.Group();
  group.name = 'aramco';
  const trash: Trash[] = [];
  const f = aramcoFrame(template);
  // The sails are a roof to the Stadium view (its name says so): seen from
  // above they fade, so the seats under them can be painted and looked at.
  const roof = new THREE.Group();
  roof.name = 'aramco-roof';
  group.add(roof);

  // White membrane, a little warm; it glows faintly so it is not a black dome after dark.
  const sail = new THREE.MeshStandardMaterial({
    color: 0xf5f3ee,
    emissive: 0xe9e2d2,
    emissiveIntensity: 0.14,
    roughness: 0.62,
    metalness: 0.02,
    side: THREE.FrontSide,
  });
  // The underside is what a fan looks at: the membrane lets the daylight
  // through, so from inside it reads bright.
  const under = new THREE.MeshStandardMaterial({ color: 0xf1eee6, emissive: 0xfaf7ef, emissiveIntensity: 0.95, roughness: 0.8, side: THREE.BackSide });
  // The stepped strips of glazing along the seams, seen from above as dark lines.
  const seam = new THREE.MeshStandardMaterial({ color: 0x3a4650, roughness: 0.5, side: THREE.DoubleSide });
  trash.push(under, seam);
  const glass = new THREE.MeshStandardMaterial({ color: 0x4a5863, emissive: 0x6c5a3a, emissiveIntensity: 0.2, roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide });
  const steel = new THREE.MeshStandardMaterial({ color: 0xf1efe9, emissive: 0xbdb5a3, emissiveIntensity: 0.4, roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide });
  trash.push(sail, glass, steel);

  // ---- the sails ---------------------------------------------------------
  const AS = 10; // across a sail
  const DS = 30; // down a sail
  {
    const pos: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k < f.N; k++) {
      const base = pos.length / 3;
      for (let j = 0; j <= DS; j++) {
        for (let i = 0; i <= AS; i++) {
          const s = i / AS;
          const psi = (j / DS) * footAt(s);
          const p = aramcoPoint(f, seamAngle(f, k, s, psi), psi, standOff(s, psi));
          pos.push(p[0], p[1], p[2]);
        }
      }
      for (let j = 0; j < DS; j++) {
        for (let i = 0; i < AS; i++) {
          const a0 = base + j * (AS + 1) + i;
          const a1 = a0 + 1;
          const b0 = a0 + AS + 1;
          const b1 = b0 + 1;
          idx.push(a0, b0, a1, a1, b0, b1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, sail);
    mesh.castShadow = shadows;
    roof.add(mesh);
    roof.add(new THREE.Mesh(geo, under));
    trash.push(geo);
  }

  yield;
  // ---- the seams: glazing under each raised edge, a steel fin inside --------
  {
    const gPos: number[] = [];
    const gIdx: number[] = [];
    const sPos: number[] = [];
    const sIdx: number[] = [];
    const end = footAt(0);
    for (let k = 0; k < f.N; k++) {
      const gBase = gPos.length / 3;
      const sBase = sPos.length / 3;
      for (let j = 0; j <= DS; j++) {
        const psi = (j / DS) * end;
        // Sail k-1's raised edge (s = 1) is over sail k's low edge (s = 0).
        const phi = seamAngle(f, k, 0, psi);
        const hi = aramcoPoint(f, phi, psi, standOff(1, psi));
        const lo = aramcoPoint(f, phi, psi, standOff(0, psi));
        gPos.push(hi[0], hi[1], hi[2], lo[0], lo[1], lo[2]);
        const fin = aramcoPoint(f, phi, psi, -(0.6 + 1.6 * smooth(0, 0.3, psi)));
        sPos.push(lo[0], lo[1], lo[2], fin[0], fin[1], fin[2]);
      }
      for (let j = 0; j < DS; j++) {
        const a0 = j * 2;
        gIdx.push(gBase + a0, gBase + a0 + 2, gBase + a0 + 1, gBase + a0 + 1, gBase + a0 + 2, gBase + a0 + 3);
        sIdx.push(sBase + a0, sBase + a0 + 2, sBase + a0 + 1, sBase + a0 + 1, sBase + a0 + 2, sBase + a0 + 3);
      }
    }
    // The stepped line: a dark strip on the low sail beside each seam, its
    // far edge cut in steps as the glazing is.
    const zPos: number[] = [];
    const zIdx: number[] = [];
    const STEPS = 9;
    const ZS = DS * 3;
    for (let k = 0; k < f.N; k++) {
      const zBase = zPos.length / 3;
      for (let j = 0; j <= ZS; j++) {
        const psi = 0.03 + (j / ZS) * (end - 0.03);
        const step = Math.floor((psi / end) * STEPS);
        const w = 0.022 + 0.055 * ((psi / end) * STEPS - step);
        const p0 = aramcoPoint(f, seamAngle(f, k, 0, psi), psi, standOff(0, psi) + 0.12);
        const p1 = aramcoPoint(f, seamAngle(f, k, w, psi), psi, standOff(w, psi) + 0.12);
        zPos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
      }
      for (let j = 0; j < ZS; j++) {
        const a0 = zBase + j * 2;
        zIdx.push(a0, a0 + 2, a0 + 1, a0 + 1, a0 + 2, a0 + 3);
      }
    }
    const zGeo = new THREE.BufferGeometry();
    zGeo.setAttribute('position', new THREE.Float32BufferAttribute(zPos, 3));
    zGeo.setIndex(zIdx);
    zGeo.computeVertexNormals();
    roof.add(new THREE.Mesh(zGeo, seam));
    trash.push(zGeo);
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
    gGeo.setIndex(gIdx);
    gGeo.computeVertexNormals();
    roof.add(new THREE.Mesh(gGeo, glass));
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
    sGeo.setIndex(sIdx);
    sGeo.computeVertexNormals();
    roof.add(new THREE.Mesh(sGeo, steel));
    trash.push(gGeo, sGeo);
  }

  yield;
  // ---- the opening's ring, the glass drum behind the feet, the podium ------
  const SEG = 144;
  /** A band round an ellipse: from (a0, b0, y0) to (a1, b1, y1). */
  const band = (a0: number, b0: number, y0: number, a1: number, b1: number, y1: number): THREE.BufferGeometry => {
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= SEG; i++) {
      const t = (i / SEG) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      pos.push(a0 * c, y0, b0 * s, a1 * c, y1, b1 * s);
    }
    for (let i = 0; i < SEG; i++) {
      const p = i * 2;
      idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    trash.push(geo);
    return geo;
  };

  // The ring: a white fascia hanging from the edge of the opening, with a lip on top.
  roof.add(new THREE.Mesh(band(f.OA, f.OB, f.Y_TOP - 2.6, f.OA, f.OB, f.Y_TOP + 0.5), steel));
  roof.add(new THREE.Mesh(band(f.OA, f.OB, f.Y_TOP + 0.5, f.OA + 2.4, f.OB + 2.4, f.Y_TOP + 0.3), steel));

  // The drum of dark glass behind the sails' feet.
  const DRUM = 9;
  group.add(new THREE.Mesh(band(f.WA - DRUM, f.WB - DRUM, f.Y_DECK, f.WA - DRUM, f.WB - DRUM, f.Y_WIDE + 5), glass));

  // The podium: a deck wider than the shell, a pale edge, a shaded colonnade under it.
  const stone = new THREE.MeshStandardMaterial({ color: 0xd8d0be, roughness: 0.9, side: THREE.DoubleSide });
  const shade = new THREE.MeshStandardMaterial({ color: 0x2a2724, emissive: 0x8a6a3a, emissiveIntensity: 0.1, roughness: 0.95, side: THREE.DoubleSide });
  trash.push(stone, shade);
  const OUT = 15;
  const deck = new THREE.Mesh(band(f.WA - DRUM - 1, f.WB - DRUM - 1, f.Y_DECK, f.WA + OUT, f.WB + OUT, f.Y_DECK), stone);
  deck.receiveShadow = shadows;
  group.add(deck);
  group.add(new THREE.Mesh(band(f.WA + OUT, f.WB + OUT, f.Y_DECK - 1.7, f.WA + OUT, f.WB + OUT, f.Y_DECK + 1.1), stone));
  group.add(new THREE.Mesh(band(f.WA + OUT - 2.5, f.WB + OUT - 2.5, 0, f.WA + OUT - 2.5, f.WB + OUT - 2.5, f.Y_DECK - 1.7), shade));
  // Columns under the deck's edge.
  {
    const colGeo = new THREE.BoxGeometry(0.9, f.Y_DECK - 1.7, 0.9);
    const n = 96;
    const cols = new THREE.InstancedMesh(colGeo, stone, n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      m.makeTranslation((f.WA + OUT - 0.6) * Math.cos(t), (f.Y_DECK - 1.7) / 2, (f.WB + OUT - 0.6) * Math.sin(t));
      cols.setMatrixAt(i, m);
    }
    cols.instanceMatrix.needsUpdate = true;
    group.add(cols);
    trash.push(colGeo);
  }

  return { object: group, disposables: trash };
}
